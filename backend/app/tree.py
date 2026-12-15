"""Structural ownership and explicit release scope within a product."""

from datetime import datetime
from uuid import UUID, uuid4

from app.modules.identity.public import WorkspaceResourceNotFound
from app.modules.products.public import (
    CardBackground,
    ProductIcon,
    ProductView,
    set_background,
    set_icon,
)
from app.modules.workspaces.public import WorkspaceOperation
from app.platform.database import Base
from app.platform.exceptions import ApplicationException, Definition, FailureContext
from app.schemas.tree import (
    BacklogSwap,
    Draft,
    Item,
    NewEpic,
    NewFeature,
    NewPbi,
    NewRelease,
    PlanEpic,
    PlanFeature,
    ReleaseAssignment,
    ScopedEpic,
    ScopedFeature,
    SetBackground,
    SetIcon,
    SprintAssignment,
    SprintPlan,
    TaskSummary,
    TreeChange,
    TreeSnapshot,
)
from pydantic import TypeAdapter
from sqlalchemy import (
    BigInteger,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    Text,
    UniqueConstraint,
    func,
    select,
)
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column


class AssignmentChanged(ApplicationException[FailureContext]):
    """Another edit changed the release reviewed by the planner."""

    definition = Definition(code="assignment_changed", category="conflict", retryable=False)


class BacklogChanged(ApplicationException[FailureContext]):
    """The reviewed positions or release assignments changed."""

    definition = Definition(code="backlog_changed", category="conflict", retryable=False)


class NamedItem:
    """Composite keys keep every parent reference inside the product."""

    product_id: Mapped[UUID] = mapped_column(ForeignKey("products.id"), primary_key=True)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(120))


class Release(NamedItem, Base):
    """A planning scope, independent of work ownership."""

    __tablename__ = "releases"


class Epic(NamedItem, Base):
    """Top-level work in a product."""

    __tablename__ = "epics"


class Feature(NamedItem, Base):
    """Work belonging to exactly one epic."""

    __tablename__ = "features"
    epic_id: Mapped[UUID]
    __table_args__ = (ForeignKeyConstraint(["product_id", "epic_id"], [Epic.product_id, Epic.id]),)


class ReleaseEpic(Base):
    """An epic can be planned before it has any features."""

    __tablename__ = "release_epics"
    product_id: Mapped[UUID] = mapped_column(primary_key=True)
    release_id: Mapped[UUID] = mapped_column(primary_key=True)
    epic_id: Mapped[UUID] = mapped_column(primary_key=True)
    __table_args__ = (
        ForeignKeyConstraint(["product_id", "release_id"], [Release.product_id, Release.id]),
        ForeignKeyConstraint(["product_id", "epic_id"], [Epic.product_id, Epic.id]),
    )


class ReleaseFeature(Base):
    """A planned feature retains its structural identity."""

    __tablename__ = "release_features"
    product_id: Mapped[UUID] = mapped_column(primary_key=True)
    release_id: Mapped[UUID] = mapped_column(primary_key=True)
    feature_id: Mapped[UUID] = mapped_column(primary_key=True)
    __table_args__ = (
        ForeignKeyConstraint(["product_id", "release_id"], [Release.product_id, Release.id]),
        ForeignKeyConstraint(["product_id", "feature_id"], [Feature.product_id, Feature.id]),
    )


class Pbi(NamedItem, Base):
    """A draft always has a feature and optionally one planned release."""

    __tablename__ = "pbis"
    priority: Mapped[int]
    feature_id: Mapped[UUID]
    release_id: Mapped[UUID | None]
    __table_args__ = (
        UniqueConstraint(
            "product_id",
            "priority",
            name="uq_pbis_product_priority",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(["product_id", "feature_id"], [Feature.product_id, Feature.id]),
        ForeignKeyConstraint(
            ["product_id", "release_id", "feature_id"],
            [ReleaseFeature.product_id, ReleaseFeature.release_id, ReleaseFeature.feature_id],
        ),
    )


async def _parent[T: NamedItem](db: AsyncSession, model: type[T], product: UUID, item: UUID) -> T:
    row = await db.get(model, (product, item))
    if row is None:
        raise WorkspaceResourceNotFound()
    return row


async def _include(db: AsyncSession, release: UUID, item: Epic | Feature) -> None:
    # A feature's ancestors must be traversable even when it has no PBIs.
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


async def _branch(
    db: AsyncSession, product: UUID, change: NewEpic | NewFeature | PlanEpic | PlanFeature
) -> Epic | Feature:
    if isinstance(change, PlanFeature):
        return await _parent(db, Feature, product, change.feature_id)
    if isinstance(change, PlanEpic):
        return await _parent(db, Epic, product, change.epic_id)
    if isinstance(change, NewFeature):
        await _parent(db, Epic, product, change.epic_id)
        item = Feature(product_id=product, name=change.name, epic_id=change.epic_id)
    else:
        item = Epic(product_id=product, name=change.name)
    db.add(item)
    await db.flush()
    return item


async def apply_change(op: WorkspaceOperation, product: ProductView, change: TreeChange) -> Item:
    """Resolve all submitted identities inside the locked workspace and product."""
    db = op.db
    if isinstance(change, SetBackground):
        await set_background(op, product.id, change.background)
        return Item.model_validate(product)
    if isinstance(change, SetIcon):
        await set_icon(op, product.id, change.icon)
        return Item.model_validate(product)
    if isinstance(change, NewRelease):
        release = Release(product_id=product.id, name=change.name)
        db.add(release)
        await db.flush()
        return Item.model_validate(release)
    if change.release_id is not None:
        await _parent(db, Release, product.id, change.release_id)
    if isinstance(change, NewPbi):
        feature = await _parent(db, Feature, product.id, change.feature_id)
        if change.release_id is not None:
            await _include(db, change.release_id, feature)
        # Product writes are serialized. New work starts at the top.
        highest = await db.scalar(
            select(func.max(Pbi.priority)).where(Pbi.product_id == product.id)
        )
        pbi = Pbi(
            priority=(highest or 0) + 1,
            product_id=product.id,
            name=change.name,
            feature_id=feature.id,
            release_id=change.release_id,
        )
        db.add(pbi)
        await db.flush()
        return Item.model_validate(pbi)
    branch = await _branch(db, product.id, change)
    if change.release_id is not None:
        await _include(db, change.release_id, branch)
    return Item.model_validate(branch)


async def snapshot(db: AsyncSession, product: ProductView) -> TreeSnapshot:
    """Fetch each collection once, with its product-local scope indexed by item."""

    async def items[T: NamedItem](model: type[T]):
        return await db.scalars(
            select(model)
            .where(model.product_id == product.id)
            .order_by(func.lower(model.name), model.id)
        )

    epic_scope: dict[UUID, list[UUID]] = {}
    for link in await db.scalars(select(ReleaseEpic).where(ReleaseEpic.product_id == product.id)):
        epic_scope.setdefault(link.epic_id, []).append(link.release_id)
    feature_scope: dict[UUID, list[UUID]] = {}
    for scope in await db.scalars(
        select(ReleaseFeature).where(ReleaseFeature.product_id == product.id)
    ):
        feature_scope.setdefault(scope.feature_id, []).append(scope.release_id)
    return TreeSnapshot(
        icon=TypeAdapter(ProductIcon).validate_python(product.icon),
        background=TypeAdapter(CardBackground).validate_python(product.background),
        releases=[Item.model_validate(r) for r in await items(Release)],
        epics=[
            ScopedEpic(id=e.id, name=e.name, release_ids=epic_scope.get(e.id, []))
            for e in await items(Epic)
        ],
        features=[
            ScopedFeature(
                id=f.id, name=f.name, epic_id=f.epic_id, release_ids=feature_scope.get(f.id, [])
            )
            for f in await items(Feature)
        ],
        pbis=[Draft.model_validate(p) for p in await items(Pbi)],
        sprints=await _plans(db, product.id),
        tasks=[
            TaskSummary.model_validate(row)
            for row in await db.execute(
                select(Task.id, Task.name, PbiSpecification.pbi_id)
                .join(PbiSpecification)
                .where(PbiSpecification.product_id == product.id)
                .order_by(func.lower(Task.name), Task.id)
            )
        ],
    )


class ReleaseChange(Base):
    """Append one transition for each actual change in planned release."""

    __tablename__ = "pbi_release_changes"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    product_id: Mapped[UUID]
    pbi_id: Mapped[UUID]
    previous_release_id: Mapped[UUID | None]
    release_id: Mapped[UUID | None]
    changed_by: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"))
    changed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.clock_timestamp()
    )
    __table_args__ = (
        ForeignKeyConstraint(["product_id", "pbi_id"], [Pbi.product_id, Pbi.id]),
        ForeignKeyConstraint(
            ["product_id", "previous_release_id"], [Release.product_id, Release.id]
        ),
        ForeignKeyConstraint(["product_id", "release_id"], [Release.product_id, Release.id]),
    )


async def assign_release(
    db: AsyncSession, product_id: UUID, pbi_id: UUID, change: ReleaseAssignment, account_id: UUID
) -> None:
    """Compare under the product lock and preserve explicit scope in the old release."""
    item = await _parent(db, Pbi, product_id, pbi_id)
    if change.release_id is not None:
        await _parent(db, Release, product_id, change.release_id)
    if item.release_id == change.release_id:
        return
    if item.release_id != change.expected_release_id:
        raise AssignmentChanged(FailureContext())
    if change.release_id is not None:
        feature = await _parent(db, Feature, product_id, item.feature_id)
        await _include(db, change.release_id, feature)
    db.add(
        ReleaseChange(
            product_id=product_id,
            pbi_id=pbi_id,
            previous_release_id=item.release_id,
            release_id=change.release_id,
            changed_by=account_id,
        )
    )
    item.release_id = change.release_id


async def swap_priority(db: AsyncSession, product_id: UUID, change: BacklogSwap) -> None:
    """Compare both rows under the product lock. Only their priorities can change."""
    item = await _parent(db, Pbi, product_id, change.item.id)
    neighbor = await _parent(db, Pbi, product_id, change.neighbor.id)
    for row, expected in ((item, change.item), (neighbor, change.neighbor)):
        if row.priority != expected.priority or row.release_id != expected.release_id:
            raise BacklogChanged(FailureContext())
    item.priority, neighbor.priority = neighbor.priority, item.priority


class PbiSpecification(Base):
    """The revision covers the entire specification including task links."""

    __tablename__ = "pbi_specifications"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    product_id: Mapped[UUID]
    pbi_id: Mapped[UUID]
    revision: Mapped[int]
    goal: Mapped[str] = mapped_column(Text)
    scope: Mapped[str] = mapped_column(Text)
    rules: Mapped[str] = mapped_column(Text)
    examples: Mapped[str] = mapped_column(Text)
    questions: Mapped[str] = mapped_column(Text)
    __table_args__ = (
        UniqueConstraint("product_id", "pbi_id"),
        ForeignKeyConstraint(["product_id", "pbi_id"], [Pbi.product_id, Pbi.id]),
    )


class Criterion(Base):
    """Position provides a readable number, while links always use the ID."""

    __tablename__ = "pbi_criteria"
    spec_id: Mapped[UUID] = mapped_column(ForeignKey(PbiSpecification.id), primary_key=True)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    position: Mapped[int]
    text: Mapped[str] = mapped_column(Text)
    __table_args__ = (UniqueConstraint("spec_id", "position"),)


class Task(Base):
    """An optional decomposition that inherits its parent's release."""

    __tablename__ = "pbi_tasks"
    spec_id: Mapped[UUID] = mapped_column(ForeignKey(PbiSpecification.id), primary_key=True)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(120))
    change: Mapped[str] = mapped_column(Text)
    limits: Mapped[str] = mapped_column(Text)


class TaskCriterion(Base):
    """Both ends of a link must belong to this specification."""

    __tablename__ = "task_criteria"
    spec_id: Mapped[UUID] = mapped_column(primary_key=True)
    task_id: Mapped[UUID] = mapped_column(primary_key=True)
    criterion_id: Mapped[UUID] = mapped_column(primary_key=True)
    __table_args__ = (
        ForeignKeyConstraint(["spec_id", "task_id"], [Task.spec_id, Task.id]),
        ForeignKeyConstraint(["spec_id", "criterion_id"], [Criterion.spec_id, Criterion.id]),
    )


class SprintNameTaken(ApplicationException[FailureContext]):
    """Sprint names distinguish plans within a product."""

    definition = Definition(code="sprint_name_taken", category="conflict", retryable=False)


class SprintConflict(ApplicationException[FailureContext]):
    """A PBI cannot be moved out of a different sprint implicitly."""

    definition = Definition(code="sprint_conflict", category="conflict", retryable=False)


class Sprint(NamedItem, Base):
    """A named selection of work across product branches."""

    __tablename__ = "sprints"


Index(
    "uq_sprints_product_name", Sprint.product_id, func.lower(func.btrim(Sprint.name)), unique=True
)


class SprintMembership(Base):
    """A PBI can belong to at most one planned sprint."""

    __tablename__ = "sprint_memberships"
    product_id: Mapped[UUID] = mapped_column(primary_key=True)
    pbi_id: Mapped[UUID] = mapped_column(primary_key=True)
    sprint_id: Mapped[UUID]
    __table_args__ = (
        ForeignKeyConstraint(["product_id", "pbi_id"], [Pbi.product_id, Pbi.id]),
        ForeignKeyConstraint(["product_id", "sprint_id"], [Sprint.product_id, Sprint.id]),
    )


async def _plans(db: AsyncSession, product_id: UUID) -> list[SprintPlan]:
    memberships = await db.scalars(
        select(SprintMembership)
        .where(SprintMembership.product_id == product_id)
        .order_by(SprintMembership.pbi_id)
    )
    members: dict[UUID, list[UUID]] = {}
    for row in memberships:
        members.setdefault(row.sprint_id, []).append(row.pbi_id)
    plans = await db.scalars(
        select(Sprint)
        .where(Sprint.product_id == product_id)
        .order_by(func.lower(Sprint.name), Sprint.id)
    )
    return [SprintPlan(id=s.id, name=s.name, pbi_ids=members.get(s.id, [])) for s in plans]


async def create_sprint(db: AsyncSession, product_id: UUID, name: str) -> Item:
    """Check the normalized name while holding the product write lock."""
    existing = await db.scalar(
        select(Sprint.id).where(
            Sprint.product_id == product_id, func.lower(func.btrim(Sprint.name)) == func.lower(name)
        )
    )
    if existing is not None:
        raise SprintNameTaken(FailureContext())
    sprint = Sprint(product_id=product_id, name=name)
    db.add(sprint)
    await db.flush()
    return Item.model_validate(sprint)


async def assign_sprint(
    db: AsyncSession, product_id: UUID, pbi_id: UUID, assignment: SprintAssignment
) -> None:
    """Repeat requests safely and never overwrite another plan under the product lock."""
    await _parent(db, Sprint, product_id, assignment.sprint_id)
    await _parent(db, Pbi, product_id, pbi_id)
    current = await db.get(SprintMembership, (product_id, pbi_id))
    if current is None:
        if assignment.included:
            db.add(
                SprintMembership(
                    product_id=product_id, pbi_id=pbi_id, sprint_id=assignment.sprint_id
                )
            )
        return
    if current.sprint_id != assignment.sprint_id:
        raise SprintConflict(FailureContext())
    if not assignment.included:
        await db.delete(current)
