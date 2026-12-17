"""Reorder only visible positions in the reviewed sequence under the product lock."""

from uuid import UUID

from app.modules.products.tree.exceptions import BacklogChanged
from app.modules.products.tree.repositories import TreeWriter
from app.modules.products.tree.schemas import (
    BacklogPosition,
    PriorityOrder,
    Reposition,
    SiblingOrder,
)


def _order(ids: list[UUID], request: Reposition) -> dict[UUID, int]:
    visible = set(request.visible)
    slots = [index for index, key in enumerate(ids) if key in visible]
    if [ids[i] for i in slots] != request.visible:
        raise BacklogChanged()
    if request.id not in visible or request.target_id not in visible:
        raise BacklogChanged()
    target = request.visible.index(request.target_id)
    arranged = request.visible.copy()
    arranged.remove(request.id)
    arranged.insert(target, request.id)
    return dict(zip(arranged, slots, strict=True))


async def reposition(tree: TreeWriter, request: PriorityOrder | SiblingOrder) -> None:
    """Compare every slot, including gaps outside the current filter."""
    if isinstance(request, PriorityOrder):
        rows = await tree.backlog()
        if request.expected != [
            BacklogPosition.model_validate(row, from_attributes=True) for row in rows
        ]:
            raise BacklogChanged()
        ranks = [p.priority for p in rows]
        slots = _order([p.id for p in rows], request)
        for pbi in rows:
            if pbi.id in slots:
                pbi.priority = ranks[slots[pbi.id]]
        return
    siblings = await tree.siblings(request.kind, request.parent_id)
    ids = [row.id for row in siblings]
    if request.expected != ids:
        raise BacklogChanged()
    slots = _order(ids, request)
    for index, row in enumerate(siblings):
        row.sort_index = slots.get(row.id, index)
