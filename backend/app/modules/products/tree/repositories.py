"""All tree queries and writes participate in the authorized workspace transaction."""

from dataclasses import dataclass
from uuid import UUID

from app.modules.identity.public import WorkspaceResourceNotFound
from app.modules.products.tree.entities import (
    Criterion,
    Epic,
    Feature,
    NamedItem,
    Pbi,
    PbiSpecification,
    Release,
    ReleaseChange,
    ReleaseEpic,
    ReleaseFeature,
    Sprint,
    SprintMembership,
    Task,
    TaskCriterion,
)
from app.modules.products.tree.exceptions import SprintNameTaken
from app.platform.persistence import translate_unique
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession


async def require_item[T: NamedItem](
    db: AsyncSession, model: type[T], product: UUID, item: UUID
) -> T:
    """Reject missing and cross-product references alike."""
    row = await db.get(model, (product, item))
    if row is None:
        raise WorkspaceResourceNotFound()
    return row


async def include(db: AsyncSession, release: UUID, item: Epic | Feature) -> None:
    """Plan a branch and its ancestors, even before the first PBI exists."""
    epic = item.id if isinstance(item, Epic) else item.epic_id
    await db.execute(
        insert(ReleaseEpic)
        .values(product_id=item.product_id, release_id=release, epic_id=epic)
        .on_conflict_do_nothing()
    )
    if isinstance(item, Feature):
        await db.execute(
            insert(ReleaseFeature)
            .values(product_id=item.product_id, release_id=release, feature_id=item.id)
            .on_conflict_do_nothing()
        )


async def add[T: NamedItem](db: AsyncSession, item: T) -> T:
    """Flush the generated identity before creating scope links."""
    db.add(item)
    await db.flush()
    return item


async def highest_priority(db: AsyncSession, product_id: UUID) -> int:
    """Read the highest existing position under the product lock."""
    return await db.scalar(select(func.max(Pbi.priority)).where(Pbi.product_id == product_id)) or 0


def move(db: AsyncSession, item: Pbi, release_id: UUID | None, account_id: UUID) -> None:
    """Stage an assignment and its history entry together."""
    db.add(
        ReleaseChange(
            product_id=item.product_id,
            pbi_id=item.id,
            previous_release_id=item.release_id,
            release_id=release_id,
            changed_by=account_id,
        )
    )
    item.release_id = release_id


@dataclass(frozen=True)
class TaskRow:
    """Fields needed for the explorer without loading the complete specification."""

    id: UUID
    name: str
    pbi_id: UUID


@dataclass(frozen=True)
class TreeRows:
    """One product's structural rows and release membership indexes."""

    releases: list[Release]
    epics: list[Epic]
    features: list[Feature]
    pbis: list[Pbi]
    epic_scope: dict[UUID, list[UUID]]
    feature_scope: dict[UUID, list[UUID]]
    tasks: list[TaskRow]
    sprints: list[Sprint]
    sprint_members: dict[UUID, list[UUID]]


async def snapshot(db: AsyncSession, product_id: UUID) -> TreeRows:
    """Fetch each collection once, including empty planned branches."""

    async def items[T: NamedItem](model: type[T]) -> list[T]:
        return list(
            await db.scalars(
                select(model)
                .where(model.product_id == product_id)
                .order_by(func.lower(model.name), model.id)
            )
        )

    epic_scope: dict[UUID, list[UUID]] = {}
    for link in await db.scalars(select(ReleaseEpic).where(ReleaseEpic.product_id == product_id)):
        epic_scope.setdefault(link.epic_id, []).append(link.release_id)
    feature_scope: dict[UUID, list[UUID]] = {}
    for scope in await db.scalars(
        select(ReleaseFeature).where(ReleaseFeature.product_id == product_id)
    ):
        feature_scope.setdefault(scope.feature_id, []).append(scope.release_id)
    tasks = await db.execute(
        select(Task.id, Task.name, PbiSpecification.pbi_id)
        .join(PbiSpecification)
        .where(PbiSpecification.product_id == product_id)
        .order_by(func.lower(Task.name), Task.id)
    )
    memberships = await db.scalars(
        select(SprintMembership)
        .where(SprintMembership.product_id == product_id)
        .order_by(SprintMembership.pbi_id)
    )
    members: dict[UUID, list[UUID]] = {}
    for row in memberships:
        members.setdefault(row.sprint_id, []).append(row.pbi_id)
    return TreeRows(
        sprints=await items(Sprint),
        sprint_members=members,
        releases=await items(Release),
        epics=await items(Epic),
        features=await items(Feature),
        pbis=await items(Pbi),
        epic_scope=epic_scope,
        feature_scope=feature_scope,
        tasks=[TaskRow(identifier, name, pbi) for identifier, name, pbi in tasks],
    )


async def find_specification(db: AsyncSession, product: UUID, pbi: UUID) -> PbiSpecification | None:
    """Check PBI ownership before looking up its optional draft."""
    await require_item(db, Pbi, product, pbi)
    return await db.scalar(
        select(PbiSpecification).where(
            PbiSpecification.product_id == product, PbiSpecification.pbi_id == pbi
        )
    )


async def criteria(db: AsyncSession, spec: UUID) -> list[Criterion]:
    """Read criteria by their stable position."""
    return list(
        await db.scalars(
            select(Criterion).where(Criterion.spec_id == spec).order_by(Criterion.position)
        )
    )


@dataclass(frozen=True)
class SpecificationRows:
    """One revision of a draft, including criteria and task links."""

    spec: PbiSpecification
    criteria: list[Criterion]
    tasks: list[Task]
    links: dict[UUID, list[UUID]]


async def read_specification(
    db: AsyncSession, product: UUID, pbi: UUID
) -> SpecificationRows | None:
    """Read all fields in the current transaction."""
    spec = await find_specification(db, product, pbi)
    if spec is None:
        return None
    return await load_specification(db, spec)


async def load_specification(db: AsyncSession, spec: PbiSpecification) -> SpecificationRows:
    """Load children of a verified specification in display order."""
    links: dict[UUID, list[UUID]] = {}
    for link in await db.scalars(
        select(TaskCriterion)
        .where(TaskCriterion.spec_id == spec.id)
        .order_by(TaskCriterion.criterion_id)
    ):
        links.setdefault(link.task_id, []).append(link.criterion_id)
    tasks = await db.scalars(
        select(Task).where(Task.spec_id == spec.id).order_by(Task.name, Task.id)
    )
    return SpecificationRows(spec, await criteria(db, spec.id), list(tasks), links)


async def create_specification(db: AsyncSession, product: UUID, pbi: UUID) -> PbiSpecification:
    """Create the draft before binding its children."""
    spec = PbiSpecification(
        product_id=product,
        pbi_id=pbi,
        revision=0,
        goal="",
        scope="",
        rules="",
        examples="",
        questions="",
    )
    db.add(spec)
    await db.flush()
    return spec


def append_criterion(db: AsyncSession, spec: UUID, position: int, text: str) -> None:
    """Append a criterion without replacing any existing IDs."""
    db.add(Criterion(spec_id=spec, position=position, text=text))


async def save_task(
    db: AsyncSession,
    spec: UUID,
    task: Task | None,
    name: str,
    change: str,
    limits: str,
    criterion_ids: tuple[UUID, ...],
) -> None:
    """Replace the links of exactly one task within its draft."""
    if task is None:
        task = Task(spec_id=spec)
        db.add(task)
    else:
        await db.execute(
            delete(TaskCriterion).where(
                TaskCriterion.spec_id == spec, TaskCriterion.task_id == task.id
            )
        )
    task.name, task.change, task.limits = name, change, limits
    await db.flush()
    db.add_all(TaskCriterion(spec_id=spec, task_id=task.id, criterion_id=c) for c in criterion_ids)


async def find_task(db: AsyncSession, spec: UUID, identifier: UUID) -> Task | None:
    """Look up a task only within the reviewed draft."""
    return await db.get(Task, (spec, identifier))


async def sprint_name_taken(db: AsyncSession, product_id: UUID, name: str) -> bool:
    """Compare names with the same normalization as the unique index."""
    existing = await db.scalar(
        select(Sprint.id).where(
            Sprint.product_id == product_id, func.lower(func.btrim(Sprint.name)) == func.lower(name)
        )
    )
    return existing is not None


async def sprint_membership(db: AsyncSession, product: UUID, pbi: UUID) -> SprintMembership | None:
    """Find the PBI's single optional sprint within this product."""
    return await db.get(SprintMembership, (product, pbi))


def add_to_sprint(db: AsyncSession, product: UUID, pbi: UUID, sprint: UUID) -> None:
    """Stage membership without touching the PBI's release."""
    db.add(SprintMembership(product_id=product, pbi_id=pbi, sprint_id=sprint))


async def insert_sprint(db: AsyncSession, product_id: UUID, name: str) -> Sprint:
    """Map the unique index race to the same failure as the locked precheck."""
    with translate_unique("uq_sprints_product_name", SprintNameTaken):
        return await add(db, Sprint(product_id=product_id, name=name))
