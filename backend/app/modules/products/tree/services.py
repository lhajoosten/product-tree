"""Product-local planning and draft rules under an existing product lock."""

from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from app.modules.products.public import Develop, pin_policy, require_decision
from app.modules.products.tree import repositories as repo
from app.modules.products.tree import versions
from app.modules.products.tree.entities import (
    Criterion,
    Epic,
    Feature,
    Pbi,
    PbiSpecification,
    Release,
    Sprint,
)
from app.modules.products.tree.exceptions import (
    AssignmentChanged,
    BacklogChanged,
    DescriptionChanged,
    EstimateChanged,
    EstimateRequired,
    SpecificationChanged,
    SprintChanged,
    SprintConflict,
    SprintNameTaken,
)
from app.modules.workspaces.public import WorkspaceOperation


async def reviewed_release(tree: repo.TreeWriter, identifier: UUID, version: int) -> Release:
    """Load editable release metadata under the product lock."""
    release = await tree.require_item(Release, identifier)
    if release.version != version:
        raise DescriptionChanged()
    return release


async def create_release(tree: repo.TreeWriter, name: str) -> Release:
    """A release can start without planned branches."""
    return await tree.add(Release(product_id=tree.product.id, name=name))


async def _check_release(tree: repo.TreeWriter, release: UUID | None) -> None:
    if release is not None:
        await tree.require_item(Release, release)


async def create_epic(tree: repo.TreeWriter, name: str, release: UUID | None) -> Epic:
    """Optionally place the new epic in an initial release."""
    await _check_release(tree, release)
    epic = await tree.add(Epic(product_id=tree.product.id, name=name))
    if release is not None:
        await tree.include(release, epic)
    return epic


async def create_feature(
    tree: repo.TreeWriter, name: str, epic: UUID, release: UUID | None
) -> Feature:
    """Validate both references before adding the feature."""
    await _check_release(tree, release)
    await tree.require_item(Epic, epic)
    feature = await tree.add(Feature(product_id=tree.product.id, name=name, epic_id=epic))
    if release is not None:
        await tree.include(release, feature)
    return feature


async def plan_epic(tree: repo.TreeWriter, epic: UUID, release: UUID) -> Epic:
    """Include the original epic even when it has no features."""
    await _check_release(tree, release)
    branch = await tree.require_item(Epic, epic)
    await tree.include(release, branch)
    return branch


async def plan_feature(tree: repo.TreeWriter, feature: UUID, release: UUID) -> Feature:
    """Share a structural feature across releases without copying it."""
    await _check_release(tree, release)
    branch = await tree.require_item(Feature, feature)
    await tree.include(release, branch)
    return branch


async def create_pbi(tree: repo.TreeWriter, name: str, feature: UUID, release: UUID | None) -> Pbi:
    """Start at the top of the backlog, optionally with one planned release."""
    await _check_release(tree, release)
    branch = await tree.require_item(Feature, feature)
    if release is not None:
        await tree.include(release, branch)
    priority = await tree.highest_priority() + 1
    return await tree.add(
        Pbi(
            product_id=tree.product.id,
            name=name,
            feature_id=branch.id,
            release_id=release,
            priority=priority,
        ),
    )


async def assign_release(
    tree: repo.TreeWriter,
    pbi: UUID,
    expected: UUID | None,
    release: UUID | None,
) -> None:
    """Keep prior scope and history intact when moving or unscheduling one PBI."""
    item = await tree.require_item(Pbi, pbi)
    await _check_release(tree, release)
    if item.release_id == release:
        return
    if item.release_id != expected:
        raise AssignmentChanged()
    if release is not None:
        feature = await tree.require_item(Feature, item.feature_id)
        await tree.include(release, feature)
    tree.move(item, release)


@dataclass(frozen=True)
class Position:
    """Identity and planning state reviewed by the caller."""

    id: UUID
    priority: int
    release_id: UUID | None


async def swap_priority(tree: repo.TreeWriter, first: Position, second: Position) -> None:
    """Compare both rows under the product lock. Only their priorities can change."""
    item = await tree.require_item(Pbi, first.id)
    neighbor = await tree.require_item(Pbi, second.id)
    for row, expected in ((item, first), (neighbor, second)):
        if row.priority != expected.priority or row.release_id != expected.release_id:
            raise BacklogChanged()
    item.priority, neighbor.priority = neighbor.priority, item.priority


@dataclass(frozen=True)
class DraftChange:
    """A proposed context and ordered criteria without task edits."""

    goal: str
    scope: str
    rules: str
    examples: str
    questions: str
    criteria: tuple[tuple[UUID | None, str], ...]


@dataclass(frozen=True)
class GoalChange:
    """A single goal, independent of other specification fields."""

    goal: str


@dataclass(frozen=True)
class TaskChange:
    """A proposed task and the criterion IDs it addresses."""

    id: UUID | None
    name: str
    change: str
    limits: str
    criterion_ids: tuple[UUID, ...]


def _edit_context(
    tree: repo.TreeWriter, spec: PbiSpecification, criteria: list[Criterion], edit: DraftChange
) -> None:
    # Existing positions are stable. Only newly appended criteria have null IDs.
    if len(edit.criteria) < len(criteria):
        raise SpecificationChanged()
    for i, (identifier, text) in enumerate(edit.criteria):
        existing = criteria[i] if i < len(criteria) else None
        if identifier != (existing.id if existing else None):
            raise SpecificationChanged()
        if existing:
            existing.text = text
        else:
            tree.append_criterion(spec.id, i + 1, text)
    spec.goal = edit.goal
    spec.scope = edit.scope
    spec.rules = edit.rules
    spec.examples = edit.examples
    spec.questions = edit.questions


async def _edit_task(
    tree: repo.TreeWriter, spec: UUID, criteria: list[Criterion], edit: TaskChange
) -> None:
    if not set(edit.criterion_ids).issubset(c.id for c in criteria):
        raise SpecificationChanged()
    task = None
    if edit.id is not None:
        task = await tree.find_task(spec, edit.id)
        if task is None:
            raise SpecificationChanged()
    await tree.save_task(
        spec, task, repo.TaskContent(edit.name, edit.change, edit.limits, edit.criterion_ids)
    )


async def save_specification(
    tree: repo.TreeWriter, pbi: UUID, revision: int, edit: DraftChange | TaskChange | GoalChange
) -> repo.SpecificationRows:
    """Compare and advance one revision for the PBI, criteria and all tasks."""
    spec = await tree.find_specification(pbi)
    if revision != (spec.revision if spec else 0):
        raise SpecificationChanged()
    if spec is None:
        spec = await tree.create_specification(pbi)
    await _require_editable(tree, pbi, edit)
    await versions.preserve(tree, spec)
    criteria = await tree.criteria(spec.id)
    if isinstance(edit, TaskChange):
        await _edit_task(tree, spec.id, criteria, edit)
    elif isinstance(edit, GoalChange):
        spec.goal = edit.goal
    else:
        _edit_context(tree, spec, criteria, edit)
    return await versions.advance(tree, spec)


async def reviewed_sprint(tree: repo.TreeWriter, identifier: UUID, version: int) -> Sprint:
    """Reject concurrent changes to the displayed plan."""
    plan = await tree.require_item(Sprint, identifier)
    if plan.state == "closed" or plan.version != version:
        raise SprintChanged()
    return plan


async def start_sprint(tree: repo.TreeWriter, plan: Sprint) -> None:
    """Serialize starts across the entire product. Capacity stays advisory."""
    if plan.state != "planned" or await tree.has_active_sprint():
        raise SprintChanged()
    plan.state = "active"
    plan.started_at = datetime.now(UTC)
    plan.started_by = tree.operation.access.account_id


async def create_sprint(tree: repo.TreeWriter, name: str) -> Sprint:
    """Check the normalized name while holding the product write lock."""
    if await tree.sprint_name_taken(name):
        raise SprintNameTaken()
    return await tree.insert_sprint(name)


async def _require_planning_estimate(tree: repo.TreeWriter, pbi: Pbi) -> None:
    if pbi.estimate_minutes is None and await tree.estimate_rule(pbi.id) == "before_planning":
        raise EstimateRequired()


async def _open_plan(tree: repo.TreeWriter, identifier: UUID) -> None:
    if (await tree.require_item(Sprint, identifier)).state == "closed":
        raise SprintConflict()


async def transfer_sprint(
    tree: repo.TreeWriter, pbi_id: UUID, source_id: UUID, destination_id: UUID
) -> None:
    """Check and update the single membership row under the product write lock."""
    await _open_plan(tree, source_id)
    await _open_plan(tree, destination_id)
    pbi = await tree.require_item(Pbi, pbi_id)
    current = await tree.sprint_membership(pbi_id)
    if current is None:
        raise SprintConflict()
    if current.sprint_id == destination_id:
        # A retry after a lost response must not reapply a later policy.
        return
    if current.sprint_id != source_id:
        raise SprintConflict()
    await _require_planning_estimate(tree, pbi)
    current.sprint_id = destination_id


async def assign_sprint(
    tree: repo.TreeWriter, pbi_id: UUID, sprint_id: UUID, included: bool
) -> None:
    """Repeat requests safely and never overwrite another plan under the product lock."""
    await _open_plan(tree, sprint_id)
    pbi = await tree.require_item(Pbi, pbi_id)
    current = await tree.sprint_membership(pbi_id)
    if current is None:
        if included:
            await _require_planning_estimate(tree, pbi)
            tree.add_to_sprint(pbi_id, sprint_id)
        return
    if current.sprint_id != sprint_id:
        raise SprintConflict()
    if not included:
        await tree.remove_sprint_membership(current)


async def estimate_pbi(
    tree: repo.TreeWriter, pbi_id: UUID, expected: int | None, minutes: int | None
) -> None:
    """Estimates belong to the PBI, independent of draft specification edits."""
    pbi = await tree.require_item(Pbi, pbi_id)
    if pbi.estimate_minutes != expected:
        raise EstimateChanged()
    pbi.estimate_minutes = minutes


async def pin_for_start(
    op: WorkspaceOperation, product_id: UUID, pbi_id: UUID, *, human: bool
) -> int:
    """Return the revision for the start event in the caller's lifecycle transaction."""
    await require_decision(op, product_id, Develop(), human=human)
    estimated, criteria = await repo.start_facts(op, product_id, pbi_id)
    return await pin_policy(op, product_id, pbi_id, estimated=estimated, criteria=criteria)


async def _require_editable(
    tree: repo.TreeWriter, pbi: UUID, edit: DraftChange | TaskChange | GoalChange
) -> None:
    """Preserve reviewed evidence until affected work is explicitly reopened."""
    history = await tree.history(pbi)
    if not history:
        return
    latest = {e.task_id: e.result for e in history}
    if latest.get(None) == "cancelled":
        raise SpecificationChanged()
    if isinstance(edit, TaskChange) and edit.id is None:
        # Completed children can advance the parent without a direct PBI event.
        if history[-1].parent_after in ("in_review", "implemented"):
            raise SpecificationChanged()
        return
    affected = [latest.get(edit.id)] if isinstance(edit, TaskChange) else list(latest.values())
    if any(stage in ("in_review", "completed", "implemented") for stage in affected):
        raise SpecificationChanged()
