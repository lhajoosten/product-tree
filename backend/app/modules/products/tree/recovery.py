"""Restore exact retirement groups under the workspace and product locks."""

from datetime import UTC, datetime
from uuid import UUID

from app.modules.products.public import (
    estimate_rules,
    lock_product,
    recovery_products,
    restore_product,
)
from app.modules.products.tree import acceptance, versions
from app.modules.products.tree.entities import (
    Epic,
    Feature,
    Pbi,
    PbiSpecification,
    Release,
    ReleaseFeature,
    Retirement,
    Sprint,
    SprintMembership,
    Task,
)
from app.modules.products.tree.exceptions import RestoreConflict, RestoreParent
from app.modules.products.tree.repositories import TreeWriter
from app.modules.products.tree.schemas import Impact
from app.modules.workspaces.public import WorkspaceOperation, WorkspaceResourceNotFound
from sqlalchemy import select, update


async def visible(op: WorkspaceOperation) -> list[Retirement]:
    """Never expose the contents of a hidden product, even through counts."""
    roots = await recovery_products(op)
    active = [p for p, record in roots.items() if record is None]
    hidden = [record for record in roots.values() if record is not None]
    rows = await op.db.scalars(
        select(Retirement)
        .where(
            Retirement.restored_at.is_(None),
            (Retirement.product_id.in_(active) | Retirement.id.in_(hidden)),
        )
        .order_by(Retirement.created_at.desc(), Retirement.id)
    )
    return list(rows)


async def restore_visible(op: WorkspaceOperation, record_id: UUID) -> None:
    """A workspace entry cannot serve as authority to modify another product."""
    row = next((r for r in await visible(op) if r.id == record_id), None)
    if row is None:
        raise WorkspaceResourceNotFound()
    if Impact.model_validate_json(row.snapshot).root.kind == "product":
        await restore_product(op, row.product_id, row.id)
        row.restored_at = datetime.now(UTC)
        return
    product = await lock_product(op, row.product_id, read=False)
    tree = TreeWriter(op, product)
    async with acceptance.protect(tree):
        await restore(tree, record_id)


async def _parent(tree: TreeWriter, saved: Impact) -> None:
    if saved.root.kind not in ("feature", "pbi", "task"):
        return
    parent = saved.parent_id
    if parent is None and saved.root.kind == "feature":
        # Original feature archives predate the parent field.
        row = await tree.operation.db.get(Feature, (tree.product.id, saved.root.id))
        if row:
            parent = row.epic_id
    if not parent:
        raise RestoreParent()
    model = {"task": Pbi, "pbi": Feature, "feature": Epic}[saved.root.kind]
    try:
        await tree.require_item(model, parent)
    except WorkspaceResourceNotFound as exc:
        raise RestoreParent() from exc
    if saved.root.kind == "task":
        await _task(tree, saved, parent)


async def _task(tree: TreeWriter, saved: Impact, parent: UUID) -> None:
    draft = await tree.read_specification(parent)
    if not draft or await tree.protected_events({parent}):
        raise RestoreConflict()
    current = {c.id: c.text for c in draft.criteria}
    if any(current.get(c.id) != c.name for c in saved.links if c.kind == "criterion"):
        raise RestoreConflict()
    await versions.preserve(tree, draft.spec)


async def _plans(tree: TreeWriter, record: UUID) -> None:
    # Hidden PBIs reserve their unique rank and assignments. Never swap an active slot.
    product = tree.product.id
    rows = await tree.operation.db.execute(
        select(
            Pbi.id,
            Pbi.estimate_minutes,
            Release.retirement_id,
            SprintMembership.sprint_id,
            Sprint.retirement_id,
        )
        .select_from(Pbi)
        .outerjoin(Release, (Release.product_id == product) & (Release.id == Pbi.release_id))
        .outerjoin(
            SprintMembership,
            (SprintMembership.product_id == product) & (SprintMembership.pbi_id == Pbi.id),
        )
        .outerjoin(
            Sprint, (Sprint.product_id == product) & (Sprint.id == SprintMembership.sprint_id)
        )
        .where(Pbi.product_id == product, Pbi.retirement_id == record)
    )
    default, pinned = await estimate_rules(tree.operation, product)
    for pbi, minutes, hidden_release, plan, hidden_plan in rows:
        if hidden_release or hidden_plan:
            raise RestoreConflict()
        if plan and minutes is None and pinned.get(pbi, default) == "before_planning":
            raise RestoreConflict()


async def _scope(tree: TreeWriter, release: UUID) -> None:
    """A linked feature may now belong to another epic. Keep both scope links."""
    rows = await tree.operation.db.scalars(
        select(Feature).where(
            Feature.product_id == tree.product.id,
            Feature.id.in_(
                select(ReleaseFeature.feature_id).where(
                    ReleaseFeature.product_id == tree.product.id,
                    ReleaseFeature.release_id == release,
                )
            ),
        )
    )
    for row in rows:
        await tree.include(release, row)


async def restore(tree: TreeWriter, record_id: UUID) -> None:
    """Reveal only original group members. Subsequent independent changes survive."""
    db = tree.operation.db
    row = await db.scalar(
        select(Retirement)
        .where(
            Retirement.product_id == tree.product.id,
            Retirement.id == record_id,
            Retirement.restored_at.is_(None),
        )
        .with_for_update()
    )
    if not row:
        raise WorkspaceResourceNotFound()
    saved = Impact.model_validate_json(row.snapshot)
    if saved.root.kind == "product":
        raise WorkspaceResourceNotFound()
    await _parent(tree, saved)
    await _plans(tree, row.id)
    if saved.root.kind == "release":
        await _scope(tree, saved.root.id)
    for model in (Epic, Feature, Pbi, Release, Sprint):
        await db.execute(
            update(model)
            .where(model.product_id == tree.product.id, model.retirement_id == row.id)
            .values(retirement_id=None)
        )
    specs = select(PbiSpecification.id).where(PbiSpecification.product_id == tree.product.id)
    await db.execute(
        update(Task)
        .where(Task.spec_id.in_(specs), Task.retirement_id == row.id)
        .values(retirement_id=None)
    )
    row.restored_at = datetime.now(UTC)
    if saved.root.kind == "task" and saved.parent_id:
        await versions.advance_parent(tree, saved.parent_id)
