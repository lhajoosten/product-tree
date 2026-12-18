"""Retirement changes visibility, never the recorded execution outcome."""

from hashlib import sha256
from uuid import UUID

from app.modules.authz.public import PermissionDenied
from app.modules.products.tree import mapping, moving, services, versions
from app.modules.products.tree.entities import (
    Epic,
    Feature,
    NamedItem,
    Pbi,
    Release,
    Retirement,
    Sprint,
    Task,
)
from app.modules.products.tree.exceptions import ImpactChanged
from app.modules.products.tree.repositories import TreeReader, TreeWriter
from app.modules.products.tree.schemas import (
    AffectedItem,
    Draft,
    Impact,
    MoveFeature,
    MovePbi,
    MoveTask,
    RecoveryEntry,
    Retire,
    RetirementTarget,
    ScopedEpic,
    ScopedFeature,
    SprintPlan,
    TaskParent,
    TaskSummary,
    TreeSnapshot,
)
from app.modules.workspaces.public import WorkspaceResourceNotFound
from pydantic import BaseModel, Field


class Branch(BaseModel):
    """Compare just the affected branch, tolerating unrelated activity."""

    parents: list[TaskParent] = Field(default_factory=list)
    epics: list[ScopedEpic] = Field(default_factory=list)
    features: list[ScopedFeature] = Field(default_factory=list)
    destinations: list[AffectedItem] = Field(default_factory=list)
    active_sprint: bool = False
    closed_sprint: bool = False
    hidden: bool = False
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


async def _task_destinations(
    tree: TreeReader, branch: Branch, data: TreeSnapshot, source: Draft
) -> None:
    candidates = [p for p in data.pbis if p.id != source.id and p.stage in ("draft", "ready")]
    revisions = await tree.revisions([p.id for p in candidates])
    sprints = {p: s.id for s in data.sprints for p in s.pbi_ids}
    names = {f.id: f.name for f in data.features}
    branch.destinations = [
        AffectedItem(id=p.id, kind="pbi", name=f"{names[p.feature_id]} / {p.name}")
        for p in candidates
    ]
    branch.parents = [
        TaskParent(
            id=p.id,
            revision=revisions.get(p.id, 0),
            release_id=p.release_id,
            sprint_id=sprints.get(p.id),
        )
        for p in candidates
    ]


async def _criteria(tree: TreeReader, pbi: Draft, tasks: list[TaskSummary]) -> list[AffectedItem]:
    spec = await tree.read_specification(pbi.id)
    if not spec:
        raise WorkspaceResourceNotFound()
    linked = {link for task in tasks for link in spec.links.get(task.id, [])}
    return [
        AffectedItem(id=c.id, name=c.text, kind="criterion")
        for c in spec.criteria
        if c.id in linked
    ]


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
        branch.links = await _criteria(tree, pbi, [task])
    elif tasks and not branch.protected and pbi.stage in ("draft", "ready"):
        branch.links = await _criteria(tree, pbi, tasks)
        if not branch.links:
            await _task_destinations(tree, branch, data, pbi)
    return _affected(task or pbi), branch


def _feature(row: ScopedFeature) -> AffectedItem:
    return AffectedItem(id=row.id, name=row.name, kind="feature")


def _epic(row: ScopedEpic) -> AffectedItem:
    return AffectedItem(id=row.id, name=row.name, kind="epic")


async def _scope(
    tree: TreeReader, target: RetirementTarget, data: TreeSnapshot
) -> tuple[AffectedItem, Branch]:
    branch = Branch(
        parent=tree.product.id, releases=[], drafts=[], tasks=[], plans=[], revisions={}
    )
    if target.kind == "product":
        if target.id != tree.product.id:
            raise WorkspaceResourceNotFound()
        branch.epics = data.epics
        branch.features = data.features
        branch.drafts = data.pbis
        branch.plans = data.sprints
        branch.releases = [r.id for r in data.releases]
        return AffectedItem(id=target.id, name=tree.product.name, kind="product"), branch
    if target.kind == "epic":
        epic = await tree.require_item(Epic, target.id)
        branch.features = [f for f in data.features if f.epic_id == epic.id]
        branch.releases = sorted(next(e.release_ids for e in data.epics if e.id == epic.id))
        branch.destinations = [_epic(e) for e in data.epics if e.id != epic.id]
        return AffectedItem(id=epic.id, name=epic.name, kind="epic"), branch
    return await _feature_scope(tree, target, data, branch)


async def _feature_scope(
    tree: TreeReader, target: RetirementTarget, data: TreeSnapshot, branch: Branch
) -> tuple[AffectedItem, Branch]:
    feature = await tree.require_item(Feature, target.id)
    branch.parent = feature.epic_id
    branch.releases = sorted(await tree.feature_releases(feature.id))
    names = {e.id: e.name for e in data.epics}
    branch.destinations = [
        AffectedItem(id=f.id, kind="feature", name=f"{names[f.epic_id]} / {f.name}")
        for f in data.features
        if f.id != feature.id
    ]
    return AffectedItem(id=feature.id, kind="feature", name=feature.name), branch


def _release_links(data: TreeSnapshot, release: UUID) -> list[AffectedItem]:
    return [_epic(e) for e in data.epics if release in e.release_ids] + [
        _feature(f) for f in data.features if release in f.release_ids
    ]


async def _plan(
    tree: TreeReader, target: RetirementTarget, data: TreeSnapshot
) -> tuple[AffectedItem, Branch]:
    sprint = target.kind == "sprint"
    row = await tree.require_item(Sprint if sprint else Release, target.id)
    branch = Branch(
        parent=tree.product.id,
        releases=[],
        drafts=[],
        tasks=[],
        plans=[],
        revisions={},
        hidden=await tree.hidden_members(row.id, sprint=sprint),
    )
    if sprint:
        branch.closed_sprint = isinstance(row, Sprint) and row.state == "closed"
        branch.active_sprint = isinstance(row, Sprint) and row.state == "active"
        members = set(next(s.pbi_ids for s in data.sprints if s.id == row.id))
        branch.drafts = [p for p in data.pbis if p.id in members]
    else:
        branch.drafts = [p for p in data.pbis if p.release_id == row.id]
        branch.links = _release_links(data, row.id)
    branch.links.extend(_affected(p) for p in branch.drafts)
    return AffectedItem(id=row.id, name=row.name, kind=target.kind), branch


def _nested(root: AffectedItem, branch: Branch, data: TreeSnapshot) -> list[Draft]:
    ids = {f.id for f in branch.features} if root.kind == "epic" else {root.id}
    return [p for p in data.pbis if p.feature_id in ids]


async def _structure(
    tree: TreeReader, target: RetirementTarget, data: TreeSnapshot
) -> tuple[AffectedItem, Branch]:
    if target.kind in ("release", "sprint"):
        root, branch = await _plan(tree, target, data)
    else:
        root, branch = await _scope(tree, target, data)
        if root.kind != "product":
            branch.drafts = _nested(root, branch, data)
    pbis = {p.id for p in branch.drafts}
    branch.tasks = [t for t in data.tasks if t.pbi_id in pbis]
    if root.kind != "product":
        branch.plans = _affected_plans(data.sprints, pbis)
    branch.revisions = await tree.revisions(list(pbis))
    branch.events = await tree.protected_events(pbis)
    branch.protected = bool(branch.events) or any(
        p.stage not in ("draft", "ready") for p in branch.drafts
    )
    return root, branch


def _children(root: AffectedItem, branch: Branch) -> list[AffectedItem]:
    if root.kind in ("task", "release", "sprint"):
        return []
    children = [_epic(e) for e in branch.epics] + [_feature(f) for f in branch.features]
    if root.kind != "pbi":
        children.extend(_affected(p) for p in branch.drafts)
    children.extend(_affected(t) for t in branch.tasks)
    return children


def _links(branch: Branch, data: TreeSnapshot) -> list[AffectedItem]:
    releases = set(branch.releases)
    for feature in branch.features:
        releases.update(feature.release_ids)
    releases.update(p.release_id for p in branch.drafts if p.release_id)
    links = [x for x in branch.links if x.kind == "criterion"]
    links.extend(
        AffectedItem(id=r.id, name=r.name, kind="release")
        for r in data.releases
        if r.id in releases
    )
    links.extend(AffectedItem(id=s.id, name=s.name, kind="sprint") for s in branch.plans)
    return links


def _protection(root: AffectedItem, branch: Branch) -> tuple[str | None, str | None]:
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
    return _branch_protection(root, branch)


def _branch_protection(root: AffectedItem, branch: Branch) -> tuple[str | None, str | None]:
    if branch.closed_sprint:
        return "Closed sprint history is retained.", "Closed sprint history is retained."
    if branch.active_sprint:
        return "Close the active sprint first.", "Close the active sprint first."
    if root.kind in ("sprint", "release") and (branch.protected or branch.hidden):
        reason = (
            "Restore linked work first."
            if branch.hidden
            else "Keep this plan with its started or reviewed work."
        )
        return reason, reason
    if branch.protected:
        return "This branch includes protected work. Archive to preserve its history.", None
    return None, None


def _path(product: str, root: AffectedItem, branch: Branch, data: TreeSnapshot) -> list[str]:
    path = [product]
    if root.kind not in ("feature", "pbi", "task"):
        return path
    feature = next(
        f
        for f in data.features
        if f.id == (root.id if root.kind == "feature" else branch.drafts[0].feature_id)
    )
    path.append(next(e.name for e in data.epics if e.id == feature.epic_id))
    if root.kind != "feature":
        path.append(feature.name)
    if root.kind == "task":
        path.append(branch.drafts[0].name)
    return path


async def preview(tree: TreeReader, target: RetirementTarget) -> Impact:
    """Compare only affected records including execution and specification versions."""
    if target.kind == "product" and tree.operation.access.role != "owner":
        raise PermissionDenied()
    data = mapping.snapshot(tree.product, await tree.snapshot())
    if target.kind in ("pbi", "task"):
        root, branch = await _work(tree, target, data)
    else:
        root, branch = await _structure(tree, target, data)
    children = _children(root, branch)
    links = branch.links if root.kind in ("sprint", "release") else _links(branch, data)
    if root.kind == "product":
        children.extend(links)
        links = []
    if not children:
        branch.destinations = []
    blocked, archive_blocked = _protection(root, branch)
    branch.revisions = dict(sorted(branch.revisions.items()))
    impact = Impact(
        root=root,
        path=_path(tree.product.name, root, branch, data),
        destinations=branch.destinations,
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


def entries(rows: list[Retirement]) -> list[RecoveryEntry]:
    """Explain missing ancestors before the user tries to restore a child."""
    impacts = [Impact.model_validate_json(row.snapshot) for row in rows]
    hidden: set[tuple[UUID, UUID]] = set()
    for row, saved in zip(rows, impacts, strict=True):
        hidden.add((row.product_id, saved.root.id))
        if not saved.destination_id:
            hidden.update((row.product_id, item.id) for item in saved.children)
    result = []
    for row, saved in zip(rows, impacts, strict=True):
        item = _entry(row, saved)
        item.parent_hidden = (
            row.product_id,
            saved.parent_id,
        ) in hidden and saved.root.kind != "product"
        result.append(item)
    return result


def entry(row: Retirement) -> RecoveryEntry:
    """Use the archived label even when the original path has disappeared."""
    return _entry(row, Impact.model_validate_json(row.snapshot))


def _entry(row: Retirement, saved: Impact) -> RecoveryEntry:
    note = None
    if saved.root.kind in ("sprint", "release"):
        note = "Restores the plan without reassigning PBIs. Current assignments stay unchanged."
    elif saved.destination_id:
        note = "Moved children stay with their new parent."
    return RecoveryEntry.model_validate(
        {
            "id": row.id,
            "root": saved.root,
            "product_id": row.product_id,
            "path": saved.path,
            "note": note,
            "count": 0 if saved.destination_id else len(saved.children),
            "state": row.state,
        }
    )


async def _root(
    tree: TreeWriter, target: RetirementTarget, parent: UUID | None
) -> NamedItem | Task | None:
    if target.kind == "product":
        return None
    if target.kind != "task":
        return await tree.require_item(
            {"release": Release, "sprint": Sprint, "pbi": Pbi, "feature": Feature, "epic": Epic}[
                target.kind
            ],
            target.id,
        )
    if not parent:
        raise WorkspaceResourceNotFound()
    spec = await tree.find_specification(parent)
    if not spec or not (row := await tree.find_task(spec.id, target.id)):
        raise WorkspaceResourceNotFound()
    await versions.preserve(tree, spec)
    return row


async def _parent(tree: TreeWriter, identifier: UUID) -> TaskParent:
    row = await tree.require_item(Pbi, identifier)
    plan = await tree.sprint_membership(identifier)
    spec = await tree.find_specification(identifier)
    return TaskParent(
        id=row.id,
        revision=spec.revision if spec else 0,
        release_id=row.release_id,
        sprint_id=plan.sprint_id if plan else None,
    )


async def _relocate(tree: TreeWriter, impact: Impact, destination: UUID) -> None:
    if not any(d.id == destination for d in impact.destinations):
        raise ImpactChanged()
    for child in impact.children:
        if impact.root.kind == "pbi":
            await moving.move(
                tree,
                MoveTask(
                    kind="task",
                    id=child.id,
                    source=await _parent(tree, impact.root.id),
                    destination=await _parent(tree, destination),
                    criterion_ids=[],
                ),
            )
        elif child.kind == "feature" and impact.root.kind == "epic":
            await moving.move(
                tree,
                MoveFeature(
                    kind="feature",
                    id=child.id,
                    source_id=impact.root.id,
                    destination_id=destination,
                    release_ids=list(await tree.feature_releases(child.id)),
                ),
            )
        elif child.kind == "pbi" and impact.root.kind == "feature":
            item = await tree.require_item(Pbi, child.id)
            plan = await tree.sprint_membership(child.id)
            await moving.move(
                tree,
                MovePbi(
                    kind="pbi",
                    id=child.id,
                    source_id=impact.root.id,
                    destination_id=destination,
                    release_id=item.release_id,
                    sprint_id=plan.sprint_id if plan else None,
                ),
            )
    impact.destination_id = destination


async def _detach(tree: TreeWriter, impact: Impact) -> None:
    for link in impact.links:
        if link.kind != "pbi":
            continue
        if impact.root.kind == "sprint":
            await services.assign_sprint(tree, link.id, impact.root.id, False)
        elif impact.root.kind == "release":
            await services.assign_release(tree, link.id, impact.root.id, None)


async def retire(tree: TreeWriter, request: Retire) -> RecoveryEntry:
    """Never rely on a caller-supplied list of affected work."""
    impact = await preview(tree, request.target)
    if request.version != impact.version:
        raise ImpactChanged()
    if request.destination_id is not None:
        if request.state != "trashed":
            raise ImpactChanged()
        await _relocate(tree, impact, request.destination_id)
    elif impact.archive_blocked or (request.state == "trashed" and impact.blocked):
        raise ImpactChanged()
    await _detach(tree, impact)
    impact.destinations = []
    root = await _root(tree, request.target, impact.parent_id)
    result = entry(await tree.retire_branch(root, request.state, impact.model_dump_json()))
    if isinstance(root, Task) and impact.parent_id:
        await versions.advance_parent(tree, impact.parent_id)
    return result
