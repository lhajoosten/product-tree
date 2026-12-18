"""Close one active sprint against a reviewed snapshot, in one transaction."""

from datetime import UTC, datetime

from app.modules.products.tree import mapping, services
from app.modules.products.tree.entities import Sprint
from app.modules.products.tree.exceptions import SprintChanged
from app.modules.products.tree.repositories import TreeWriter
from app.modules.products.tree.schemas import CloseSprint, SprintClosure, SprintOutcome


async def _destination(tree: TreeWriter, body: CloseSprint) -> Sprint | None:
    if body.destination_id is None:
        if body.destination_version is not None:
            raise SprintChanged()
        return None
    target = await tree.require_item(Sprint, body.destination_id)
    if target.state != "planned" or target.version != body.destination_version:
        raise SprintChanged()
    return target


async def close(tree: TreeWriter, plan: Sprint, body: CloseSprint) -> None:
    """Keep delivered and cancelled membership, moving only unfinished work."""
    if plan.state != "active" or await tree.hidden_members(plan.id, sprint=True):
        raise SprintChanged()
    target = await _destination(tree, body)
    data = mapping.snapshot(tree.product, await tree.snapshot())
    included = set(next(p.pbi_ids for p in data.sprints if p.id == plan.id))
    items = [
        SprintOutcome.model_validate(p, from_attributes=True) for p in data.pbis if p.id in included
    ]
    if items != body.items:
        raise SprintChanged()
    for item in items:
        if item.stage in ("done", "cancelled"):
            continue
        if target:
            await services.transfer_sprint(tree, item.id, plan.id, target.id)
        else:
            await services.assign_sprint(tree, item.id, plan.id, False)
    plan.closure_record = SprintClosure(
        closed_at=datetime.now(UTC),
        closed_by=tree.operation.access.account_id,
        items=items,
        destination_id=body.destination_id,
        destination_name=target.name if target else None,
    ).model_dump_json()
    plan.state = "closed"
