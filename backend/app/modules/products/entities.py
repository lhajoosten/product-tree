"""Products inherit their owning workspace's access boundary."""

from datetime import datetime
from uuid import UUID, uuid4

from app.modules.products.contracts import PRODUCT_ROLES, ProductRole
from app.platform.database import Base
from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column


class Product(Base):
    """The stable root of a product tree."""

    __tablename__ = "products"
    purpose: Mapped[str | None] = mapped_column(Text)
    objective: Mapped[str | None] = mapped_column(Text)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    workspace_id: Mapped[UUID] = mapped_column(ForeignKey("workspaces.id"))
    name: Mapped[str] = mapped_column(String(120))
    retirement_id: Mapped[UUID | None]
    icon: Mapped[str] = mapped_column(String(24), server_default="box")
    background: Mapped[str] = mapped_column(String(24), server_default="mountains")

    __table_args__ = (
        UniqueConstraint("workspace_id", "id", name="uq_product_scope"),
        Index(
            "uq_products_workspace_name", workspace_id, func.lower(func.btrim(name)), unique=True
        ),
    )


class ProductGrant(Base):
    """Membership deletion removes every grant, including dormant grants."""

    __tablename__ = "product_grants"
    workspace_id: Mapped[UUID] = mapped_column(primary_key=True)
    product_id: Mapped[UUID] = mapped_column(primary_key=True)
    member_id: Mapped[UUID] = mapped_column(primary_key=True)
    role: Mapped[ProductRole] = mapped_column(String(24), primary_key=True)
    __table_args__ = (
        CheckConstraint(role.in_(PRODUCT_ROLES), name="ck_product_grants_role"),
        ForeignKeyConstraint(
            ["workspace_id", "product_id"], ["products.workspace_id", "products.id"]
        ),
        ForeignKeyConstraint(
            ["workspace_id", "member_id"],
            ["workspace_memberships.workspace_id", "workspace_memberships.account_id"],
            ondelete="CASCADE",
        ),
    )


class ProductGrantChange(Base):
    """Keep explicit grant decisions after membership ends."""

    __tablename__ = "product_grant_changes"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    workspace_id: Mapped[UUID]
    product_id: Mapped[UUID]
    member_id: Mapped[UUID]
    actor_id: Mapped[UUID]
    role: Mapped[ProductRole] = mapped_column(String(24))
    granted: Mapped[bool]
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    __table_args__ = (
        CheckConstraint(role.in_(PRODUCT_ROLES), name="ck_product_grant_changes_role"),
    )


class PolicyChange(Base):
    """Append a complete snapshot and the scope confirmed under the product lock."""

    __tablename__ = "product_policy_changes"
    product_id: Mapped[UUID] = mapped_column(ForeignKey("products.id"), primary_key=True)
    revision: Mapped[int] = mapped_column(primary_key=True)
    rules: Mapped[dict[str, str | int]] = mapped_column(JSONB)
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"))
    changed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.clock_timestamp()
    )
    reason: Mapped[str | None]
    apply_unfinished: Mapped[bool]
    affected: Mapped[list[UUID]] = mapped_column(ARRAY(Uuid))


class PinnedPolicy(Base):
    """One effective snapshot per started PBI. Tasks always consult this same row."""

    __tablename__ = "pbi_policies"
    product_id: Mapped[UUID] = mapped_column(primary_key=True)
    pbi_id: Mapped[UUID] = mapped_column(primary_key=True)
    start_revision: Mapped[int]
    rules: Mapped[dict[str, str | int]] = mapped_column(JSONB)
    finished: Mapped[bool] = mapped_column(default=False)
    __table_args__ = (
        ForeignKeyConstraint(["product_id", "pbi_id"], ["pbis.product_id", "pbis.id"]),
    )
