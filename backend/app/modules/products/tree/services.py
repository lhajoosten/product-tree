"""Product-local planning and draft rules under an existing product lock."""

from dataclasses import dataclass
from uuid import UUID

from app.modules.products.tree import repositories as repo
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
    SpecificationChanged,
    SprintConflict,
    SprintNameTaken,
)
from app.platform.exceptions import FailureContext
from sqlalchemy.ext.asyncio import AsyncSession


async def create_release(db: AsyncSession, product: UUID, name: str) -> Release:
    """A release can start without planned branches."""
    return await repo.add(db, Release(product_id=product, name=name))


async def _check_release(db: AsyncSession, product: UUID, release: UUID | None) -> None:
    if release is not None:
        await repo.require_item(db, Release, product, release)


async def create_epic(db: AsyncSession, product: UUID, name: str, release: UUID | None) -> Epic:
    """Optionally place the new epic in an initial release."""
    await _check_release(db, product, release)
    epic = await repo.add(db, Epic(product_id=product, name=name))
    if release is not None:
        await repo.include(db, release, epic)
    return epic


async def create_feature(
    db: AsyncSession, product: UUID, name: str, epic: UUID, release: UUID | None
) -> Feature:
    """Validate both references before adding the feature."""
    await _check_release(db, product, release)
    await repo.require_item(db, Epic, product, epic)
    feature = await repo.add(db, Feature(product_id=product, name=name, epic_id=epic))
    if release is not None:
        await repo.include(db, release, feature)
    return feature


async def plan_epic(db: AsyncSession, product: UUID, epic: UUID, release: UUID) -> Epic:
    """Include the original epic even when it has no features."""
    await _check_release(db, product, release)
    branch = await repo.require_item(db, Epic, product, epic)
    await repo.include(db, release, branch)
    return branch


async def plan_feature(db: AsyncSession, product: UUID, feature: UUID, release: UUID) -> Feature:
    """Share a structural feature across releases without copying it."""
    await _check_release(db, product, release)
    branch = await repo.require_item(db, Feature, product, feature)
    await repo.include(db, release, branch)
    return branch


async def create_pbi(
    db: AsyncSession, product: UUID, name: str, feature: UUID, release: UUID | None
) -> Pbi:
    """Start at the top of the backlog, optionally with one planned release."""
    await _check_release(db, product, release)
    branch = await repo.require_item(db, Feature, product, feature)
    if release is not None:
        await repo.include(db, release, branch)
    priority = await repo.highest_priority(db, product) + 1
    return await repo.add(
        db,
        Pbi(
            product_id=product,
            name=name,
            feature_id=branch.id,
            release_id=release,
            priority=priority,
        ),
    )


async def assign_release(
    db: AsyncSession,
    product: UUID,
    pbi: UUID,
    expected: UUID | None,
    release: UUID | None,
    account: UUID,
) -> None:
    """Keep prior scope and history intact when moving or unscheduling one PBI."""
    item = await repo.require_item(db, Pbi, product, pbi)
    await _check_release(db, product, release)
    if item.release_id == release:
        return
    if item.release_id != expected:
        raise AssignmentChanged(FailureContext())
    if release is not None:
        feature = await repo.require_item(db, Feature, product, item.feature_id)
        await repo.include(db, release, feature)
    repo.move(db, item, release, account)


@dataclass(frozen=True)
class Position:
    """Identity and planning state reviewed by the caller."""

    id: UUID
    priority: int
    release_id: UUID | None


async def swap_priority(db: AsyncSession, product: UUID, first: Position, second: Position) -> None:
    """Compare both rows under the product lock. Only their priorities can change."""
    item = await repo.require_item(db, Pbi, product, first.id)
    neighbor = await repo.require_item(db, Pbi, product, second.id)
    for row, expected in ((item, first), (neighbor, second)):
        if row.priority != expected.priority or row.release_id != expected.release_id:
            raise BacklogChanged(FailureContext())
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
class TaskChange:
    """A proposed task and the criterion IDs it addresses."""

    id: UUID | None
    name: str
    change: str
    limits: str
    criterion_ids: tuple[UUID, ...]


def _edit_context(
    db: AsyncSession, spec: PbiSpecification, criteria: list[Criterion], edit: DraftChange
) -> None:
    # Existing positions are stable. Only newly appended criteria have null IDs.
    if len(edit.criteria) < len(criteria):
        raise SpecificationChanged(FailureContext())
    for i, (identifier, text) in enumerate(edit.criteria):
        existing = criteria[i] if i < len(criteria) else None
        if identifier != (existing.id if existing else None):
            raise SpecificationChanged(FailureContext())
        if existing:
            existing.text = text
        else:
            repo.append_criterion(db, spec.id, i + 1, text)
    spec.goal = edit.goal
    spec.scope = edit.scope
    spec.rules = edit.rules
    spec.examples = edit.examples
    spec.questions = edit.questions


async def _edit_task(
    db: AsyncSession, spec: UUID, criteria: list[Criterion], edit: TaskChange
) -> None:
    if not set(edit.criterion_ids).issubset(c.id for c in criteria):
        raise SpecificationChanged(FailureContext())
    task = None
    if edit.id is not None:
        task = await repo.find_task(db, spec, edit.id)
        if task is None:
            raise SpecificationChanged(FailureContext())
    await repo.save_task(db, spec, task, edit.name, edit.change, edit.limits, edit.criterion_ids)


async def save_specification(
    db: AsyncSession, product: UUID, pbi: UUID, revision: int, edit: DraftChange | TaskChange
) -> repo.SpecificationRows:
    """Compare and advance one revision for the PBI, criteria and all tasks."""
    spec = await repo.find_specification(db, product, pbi)
    if revision != (spec.revision if spec else 0):
        raise SpecificationChanged(FailureContext())
    if spec is None:
        spec = await repo.create_specification(db, product, pbi)
    criteria = await repo.criteria(db, spec.id)
    if isinstance(edit, TaskChange):
        await _edit_task(db, spec.id, criteria, edit)
    else:
        _edit_context(db, spec, criteria, edit)
    spec.revision += 1
    await db.flush()
    return await repo.load_specification(db, spec)


async def create_sprint(db: AsyncSession, product_id: UUID, name: str) -> Sprint:
    """Check the normalized name while holding the product write lock."""
    if await repo.sprint_name_taken(db, product_id, name):
        raise SprintNameTaken(FailureContext())
    return await repo.add(db, Sprint(product_id=product_id, name=name))


async def assign_sprint(
    db: AsyncSession, product_id: UUID, pbi_id: UUID, sprint_id: UUID, included: bool
) -> None:
    """Repeat requests safely and never overwrite another plan under the product lock."""
    await repo.require_item(db, Sprint, product_id, sprint_id)
    await repo.require_item(db, Pbi, product_id, pbi_id)
    current = await repo.sprint_membership(db, product_id, pbi_id)
    if current is None:
        if included:
            repo.add_to_sprint(db, product_id, pbi_id, sprint_id)
        return
    if current.sprint_id != sprint_id:
        raise SprintConflict(FailureContext())
    if not included:
        await db.delete(current)
