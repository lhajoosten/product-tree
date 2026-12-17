"""Retirement changes visibility, never the recorded execution outcome."""

from hashlib import sha256
from uuid import UUID

from app.modules.products.tree import mapping
from app.modules.products.tree.entities import Epic, Feature, NamedItem, Pbi, Retirement, Task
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
    TreeSnapshot,
)
from app.modules.workspaces.public import WorkspaceResourceNotFound
from pydantic import BaseModel, Field


class Branch(BaseModel):
    """Compare just the affected branch, tolerating unrelated activity."""

    parent: UUID
    links: list[AffectedItem] = Field(default_factory=list)
    events: int = 0
    protected: bool = False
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


def _affected(row: Draft | TaskSummary) -> AffectedItem:
    return AffectedItem(
        id=row.id, name=row.name, kind="pbi" if isinstance(row, Draft) else "task", stage=row.stage
    )


def _source(target: RetirementTarget, data: TreeSnapshot) -> tuple[TaskSummary | None, Draft]:
    task = (
        next((x for x in data.tasks if x.id == target.id), None) if target.kind == "task" else None
    )
    if target.kind == "task" and not task:
        raise WorkspaceResourceNotFound()
    pbi = next((x for x in data.pbis if x.id == (task.pbi_id if task else target.id)), None)
    if not pbi:
        raise WorkspaceResourceNotFound()
    return task, pbi


async def _work(
    tree: TreeReader, target: RetirementTarget, data: TreeSnapshot
) -> tuple[AffectedItem, Branch]:
    task, pbi = _source(target, data)
    history = await tree.history(pbi.id)
    tasks = [t for t in data.tasks if t.pbi_id == pbi.id]
    branch = Branch(
        parent=pbi.id if task else pbi.feature_id,
        releases=[pbi.release_id] if pbi.release_id else [],
        drafts=[pbi],
        tasks=tasks,
        plans=_affected_plans(data.sprints, {pbi.id}),
        revisions=await tree.revisions([pbi.id]),
        events=len(history),
        protected=any(event.action != "ready" for event in history),
    )
    if task:
        spec = await tree.read_specification(pbi.id)
        if not spec:
            raise WorkspaceResourceNotFound()
        linked = spec.links.get(task.id, [])
        branch.links = [
            AffectedItem(id=c.id, name=c.text, kind="criterion")
            for c in spec.criteria
            if c.id in linked
        ]
    return _affected(task or pbi), branch


async def _structure(
    tree: TreeReader, target: RetirementTarget, data: TreeSnapshot
) -> tuple[AffectedItem, Branch]:
    if target.kind == "epic":
        epic = await tree.require_item(Epic, target.id)
        root = AffectedItem(id=epic.id, name=epic.name, kind="epic")
        features = [f for f in data.features if f.epic_id == epic.id]
        children = [AffectedItem(id=f.id, name=f.name, kind="feature") for f in features]
        return root, Branch(
            parent=tree.product.id,
            releases=sorted(next(e.release_ids for e in data.epics if e.id == epic.id)),
            drafts=[],
            tasks=[],
            plans=[],
            revisions={},
            links=children,
        )
    feature = await tree.require_item(Feature, target.id)
    drafts = [p for p in data.pbis if p.feature_id == feature.id]
    ids = {p.id for p in drafts}
    tasks = [t for t in data.tasks if t.pbi_id in ids]
    root = AffectedItem(id=feature.id, name=feature.name, kind="feature")
    return root, Branch(
        parent=feature.epic_id,
        releases=sorted(await tree.feature_releases(feature.id)),
        drafts=drafts,
        tasks=tasks,
        plans=_affected_plans(data.sprints, ids),
        revisions=await tree.revisions(list(ids)),
    )


def _children(root: AffectedItem, branch: Branch) -> list[AffectedItem]:
    if root.kind == "epic":
        return branch.links
    if root.kind == "task":
        return []
    children = [_affected(p) for p in branch.drafts] if root.kind == "feature" else []
    return [*children, *(_affected(t) for t in branch.tasks)]


def _links(branch: Branch, data: TreeSnapshot) -> list[AffectedItem]:
    releases = set(branch.releases)
    releases.update(p.release_id for p in branch.drafts if p.release_id)
    links = [x for x in branch.links if x.kind == "criterion"]
    links.extend(
        AffectedItem(id=r.id, name=r.name, kind="release")
        for r in data.releases
        if r.id in releases
    )
    links.extend(AffectedItem(id=s.id, name=s.name, kind="sprint") for s in branch.plans)
    return links


def _protection(
    root: AffectedItem, branch: Branch, children: list[AffectedItem]
) -> tuple[str | None, str | None]:
    if root.kind == "task" and (
        root.stage != "todo" or branch.protected or branch.drafts[0].stage not in ("draft", "ready")
    ):
        reason = "Keep this task with its started or reviewed PBI. Review the parent instead."
        return reason, reason
    if root.kind == "pbi" and (root.stage not in ("draft", "ready") or branch.protected):
        return (
            "This work has started or has protected history. Archive it to keep its record.",
            None,
        )
    if children:
        return (
            "Move nested work first or archive this branch together.",
            "Move the features first." if root.kind == "epic" else None,
        )
    return None, None


async def preview(tree: TreeReader, target: RetirementTarget) -> Impact:
    """Compare only affected records including execution and specification versions."""
    data = mapping.snapshot(tree.product, await tree.snapshot())
    if target.kind in ("pbi", "task"):
        root, branch = await _work(tree, target, data)
    else:
        root, branch = await _structure(tree, target, data)
    children = _children(root, branch)
    links = _links(branch, data)
    blocked, archive_blocked = _protection(root, branch, children)
    branch.revisions = dict(sorted(branch.revisions.items()))
    impact = Impact(
        root=root,
        children=children,
        parent_id=branch.parent,
        links=links,
        blocked=blocked,
        archive_blocked=archive_blocked,
        version="",
    )
    impact.version = sha256(
        (impact.model_dump_json() + branch.model_dump_json()).encode()
    ).hexdigest()
    return impact


def entry(row: Retirement) -> RecoveryEntry:
    """Use the archived label even when the original path has disappeared."""
    saved = Impact.model_validate_json(row.snapshot)
    return RecoveryEntry.model_validate(
        {"id": row.id, "root": saved.root, "count": len(saved.children), "state": row.state}
    )


async def _root(
    tree: TreeWriter, target: RetirementTarget, parent: UUID | None
) -> NamedItem | Task:
    if target.kind != "task":
        return await tree.require_item(
            {"pbi": Pbi, "feature": Feature, "epic": Epic}[target.kind], target.id
        )
    if not parent:
        raise WorkspaceResourceNotFound()
    spec = await tree.find_specification(parent)
    if not spec or not (row := await tree.find_task(spec.id, target.id)):
        raise WorkspaceResourceNotFound()
    spec.revision += 1
    return row


async def retire(tree: TreeWriter, request: Retire) -> RecoveryEntry:
    """Never rely on a caller-supplied list of affected work."""
    impact = await preview(tree, request.target)
    if request.version != impact.version:
        raise ImpactChanged()
    if impact.archive_blocked or (request.state == "trashed" and impact.blocked):
        raise ImpactChanged()
    root = await _root(tree, request.target, impact.parent_id)
    return entry(await tree.retire_branch(root, request.state, impact.model_dump_json()))
