"""Structural ownership and explicit release scope within a product."""

from uuid import UUID, uuid4

from app.core.database import Base
from app.identity.errors import WorkspaceResourceNotFound
from app.products import Product
from app.schemas.products import CardBackground
from app.schemas.tree import (
    Draft,
    Item,
    NewEpic,
    NewFeature,
    NewPbi,
    NewRelease,
    PlanEpic,
    PlanFeature,
    ProductIcon,
    ScopedEpic,
    ScopedFeature,
    SetBackground,
    SetIcon,
    TreeChange,
    TreeSnapshot,
)
from pydantic import TypeAdapter
from sqlalchemy import ForeignKey, ForeignKeyConstraint, String, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column


class NamedItem:
    """Composite keys keep every parent reference inside the product."""

    product_id: Mapped[UUID] = mapped_column(ForeignKey(Product.id), primary_key=True)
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
    feature_id: Mapped[UUID]
    release_id: Mapped[UUID | None]
    __table_args__ = (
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


async def apply_change(db: AsyncSession, product: Product, change: TreeChange) -> Item:
    """Resolve all submitted identities inside the locked workspace and product."""
    if isinstance(change, SetBackground):
        product.background = change.background
        return Item.model_validate(product)
    if isinstance(change, SetIcon):
        product.icon = change.icon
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
        pbi = Pbi(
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


async def snapshot(db: AsyncSession, product: Product) -> TreeSnapshot:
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
    )
