"""Retirement changes visibility, never the recorded execution outcome."""

from hashlib import sha256
from uuid import UUID

from app.modules.products.tree import mapping
from app.modules.products.tree.entities import Feature, Retirement
from app.modules.products.tree.exceptions import ImpactChanged
from app.modules.products.tree.repositories import TreeReader, TreeWriter
from app.modules.products.tree.schemas import (
    AffectedItem,
    Draft,
    Impact,
    RecoveryEntry,
    Retire,
    RetirementTarget,
    SprintPlan,
    TaskSummary,
)
from pydantic import BaseModel


class Branch(BaseModel):
    """Compare just the affected branch, tolerating unrelated activity."""

    parent: UUID
    releases: list[UUID]
    drafts: list[Draft]
    tasks: list[TaskSummary]
    plans: list[SprintPlan]
    revisions: dict[UUID, int]


def _affected_plans(plans: list[SprintPlan], ids: set[UUID]) -> list[SprintPlan]:
    return [
        s.model_copy(update={"pbi_ids": [p for p in s.pbi_ids if p in ids]})
        for s in plans
        if ids.intersection(s.pbi_ids)
    ]


async def preview(tree: TreeReader, target: RetirementTarget) -> Impact:
    """Collect active descendants only, in deterministic order."""
    feature = await tree.require_item(Feature, target.id)
    data = mapping.snapshot(tree.product, await tree.snapshot())
    drafts = [p for p in data.pbis if p.feature_id == feature.id]
    ids = {p.id for p in drafts}
    tasks = [t for t in data.tasks if t.pbi_id in ids]
    plans = _affected_plans(data.sprints, ids)
    revisions = await tree.revisions(list(ids))
    branch = Branch(
        parent=feature.epic_id,
        releases=sorted(await tree.feature_releases(feature.id)),
        drafts=drafts,
        tasks=tasks,
        plans=plans,
        revisions=dict(sorted(revisions.items())),
    )
    root = AffectedItem(id=feature.id, name=feature.name, kind="feature")
    children = [AffectedItem(id=p.id, name=p.name, kind="pbi", stage=p.stage) for p in drafts]
    children.extend(AffectedItem(id=t.id, name=t.name, kind="task", stage=t.stage) for t in tasks)
    version = sha256((root.model_dump_json() + branch.model_dump_json()).encode()).hexdigest()
    return Impact(root=root, children=children, version=version)


def entry(row: Retirement) -> RecoveryEntry:
    """Use the archived label even when the original path has disappeared."""
    saved = Impact.model_validate_json(row.snapshot)
    return RecoveryEntry.model_validate(
        {"id": row.id, "root": saved.root, "count": len(saved.children), "state": row.state}
    )


async def retire(tree: TreeWriter, request: Retire) -> RecoveryEntry:
    """Never rely on a caller-supplied list of affected work."""
    impact = await preview(tree, request.target)
    if request.version != impact.version:
        raise ImpactChanged()
    feature = await tree.require_item(Feature, request.target.id)
    return entry(await tree.retire_feature(feature, impact.model_dump_json()))
