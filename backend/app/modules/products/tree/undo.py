"""Store a scoped inverse, never a copy of the workspace or its execution history."""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from app.modules.products.public import lock_product, recovery_products
from app.modules.products.tree import (
    acceptance,
    mapping,
    moving,
    ordering,
    recovery,
    retirement,
    services,
)
from app.modules.products.tree.entities import PendingUndo
from app.modules.products.tree.exceptions import UndoUnavailable
from app.modules.products.tree.repositories import TreeWriter
from app.modules.products.tree.schemas import (
    BacklogPosition,
    BacklogSwap,
    MoveFeature,
    MovePbi,
    MoveTask,
    PriorityOrder,
    RecoveryEntry,
    Retire,
    SiblingOrder,
)
from app.modules.workspaces.public import WorkspaceOperation
from pydantic import BaseModel
from sqlalchemy import select


class Restore(BaseModel):
    """An existing retirement identity, never an item supplied by a caller."""

    record: UUID
    product: bool


type Order = SiblingOrder | PriorityOrder
type Move = MoveFeature | MovePbi | MoveTask


class Relocate(BaseModel):
    """Preserve sibling position without replacing somebody else's ordering."""

    move: Move
    original: list[UUID]
    destination: list[UUID]


class Inverse(BaseModel):
    """Validated command to reverse an eligible change."""

    command: Order | Relocate | BacklogSwap | Restore


async def _save(tree: TreeWriter, command: Order | Relocate | BacklogSwap | Restore) -> str:
    op = tree.operation
    actor = op.access.account_id
    row = await op.db.get(PendingUndo, (tree.product.id, actor))
    if row is None:
        row = PendingUndo(product_id=tree.product.id, actor_id=actor)
        op.db.add(row)
    row.token = uuid4()
    row.expires_at = datetime.now(UTC) + timedelta(seconds=30)
    row.inverse = Inverse(command=command).model_dump_json()
    return str(row.token)


async def reorder(tree: TreeWriter, request: Order) -> str:
    """Move back into the original visible slot with the post-write sequence as guard."""
    await ordering.reposition(tree, request)
    await tree.operation.db.flush()
    visible = set(request.visible)
    index = request.visible.index(request.id)
    if isinstance(request, PriorityOrder):
        rows = [
            BacklogPosition.model_validate(row, from_attributes=True)
            for row in await tree.backlog()
        ]
        subset = [row.id for row in rows if row.id in visible]
        inverse = request.model_copy(
            update={"expected": rows, "visible": subset, "target_id": subset[index]}
        )
    else:
        ids = [row.id for row in await tree.siblings(request.kind, request.parent_id)]
        subset = [i for i in ids if i in visible]
        inverse = request.model_copy(
            update={"expected": ids, "visible": subset, "target_id": subset[index]}
        )
    return await _save(tree, inverse)


async def _swap(tree: TreeWriter, request: BacklogSwap) -> None:
    await services.swap_priority(
        tree, mapping.position(request.item), mapping.position(request.neighbor)
    )


async def swap(tree: TreeWriter, request: BacklogSwap) -> str:
    """Only the two exchanged priorities participate."""
    await _swap(tree, request)
    first, second = request.item, request.neighbor
    return await _save(
        tree,
        BacklogSwap(
            item=first.model_copy(update={"priority": second.priority}),
            neighbor=second.model_copy(update={"priority": first.priority}),
        ),
    )


async def _siblings(tree: TreeWriter, request: Move, *, source: bool) -> list[UUID]:
    if isinstance(request, MovePbi):
        return []
    if isinstance(request, MoveTask):
        parent = request.source.id if source else request.destination.id
    else:
        parent = request.source_id if source else request.destination_id
    return [row.id for row in await tree.siblings(request.kind, parent)]


async def _relocate(tree: TreeWriter, command: Relocate) -> None:
    request = command.move
    if isinstance(request, MovePbi):
        await moving.move(tree, request)
        return
    if await _siblings(tree, request, source=True) != command.destination:
        raise UndoUnavailable()
    if await _siblings(tree, request, source=False) != [
        key for key in command.original if key != request.id
    ]:
        raise UndoUnavailable()
    if isinstance(request, MoveTask):
        await moving.move_task(tree, request, restore_order=command.original)
        return
    await moving.move(tree, request)
    await tree.operation.db.flush()
    parent = request.destination_id
    positions = {identifier: i for i, identifier in enumerate(command.original)}
    for row in await tree.siblings(request.kind, parent):
        row.sort_index = positions[row.id]


async def move(tree: TreeWriter, request: Move) -> str:
    """Retain task links and compare both updated specification revisions on undo."""
    if isinstance(request, MoveTask):
        spec = await tree.read_specification(request.source.id)
        links = spec.links.get(request.id, []) if spec else []
        inverse = MoveTask(
            kind="task",
            id=request.id,
            source=request.destination.model_copy(
                update={"revision": request.destination.revision + 1}
            ),
            destination=request.source.model_copy(update={"revision": request.source.revision + 1}),
            criterion_ids=links,
        )
    else:
        inverse = request.model_copy(
            update={"source_id": request.destination_id, "destination_id": request.source_id}
        )
    original = await _siblings(tree, request, source=True)
    await moving.move(tree, request)
    await tree.operation.db.flush()
    destination = await _siblings(tree, request, source=False)
    return await _save(tree, Relocate(move=inverse, original=original, destination=destination))


async def retire(tree: TreeWriter, request: Retire) -> tuple[RecoveryEntry, str | None]:
    """A plain restore cannot reverse child relocation or plan detachment."""
    entry = await retirement.retire(tree, request)
    if entry.note:
        return entry, None
    return entry, await _save(tree, Restore(record=entry.id, product=entry.root.kind == "product"))


async def _apply(tree: TreeWriter, command: Order | Relocate | BacklogSwap | Restore) -> None:
    if isinstance(command, Restore):
        await recovery.restore(tree, command.record)
    elif isinstance(command, BacklogSwap):
        await _swap(tree, command)
    elif isinstance(command, (PriorityOrder, SiblingOrder)):
        await ordering.reposition(tree, command)
    else:
        await _relocate(tree, command)


async def reverse(op: WorkspaceOperation, product_id: UUID, token: UUID) -> None:
    """Serialize with other writes and consume the inverse in the same transaction."""
    # Take the product lock before the inverse row, as on forward writes.
    roots = await recovery_products(op)
    if product_id not in roots:
        raise UndoUnavailable()
    product = None if roots[product_id] else await lock_product(op, product_id, read=False)
    row = await op.db.scalar(
        select(PendingUndo)
        .where(
            PendingUndo.product_id == product_id,
            PendingUndo.actor_id == op.access.account_id,
            PendingUndo.token == token,
        )
        .with_for_update()
    )
    if not row or not row.inverse or row.expires_at <= datetime.now(UTC):
        raise UndoUnavailable()
    command = Inverse.model_validate_json(row.inverse).command
    if isinstance(command, Restore) and command.product:
        await recovery.restore_visible(op, command.record)
    else:
        if not product:
            raise UndoUnavailable()
        tree = TreeWriter(op, product)
        async with acceptance.protect(tree):
            await _apply(tree, command)
    row.inverse = None
