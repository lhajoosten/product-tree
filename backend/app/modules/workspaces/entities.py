"""Workspace and membership records."""

from uuid import UUID, uuid4

from app.modules.identity.public import ROLES, Role
from app.platform.database import Base
from sqlalchemy import CheckConstraint, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column


class Workspace(Base):
    """The resource and membership boundary."""

    __tablename__ = "workspaces"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(120))


class Membership(Base):
    """A single role per account and workspace."""

    __tablename__ = "workspace_memberships"

    workspace_id: Mapped[UUID] = mapped_column(ForeignKey("workspaces.id"), primary_key=True)
    account_id: Mapped[UUID] = mapped_column(
        ForeignKey("accounts.id"), primary_key=True, index=True
    )
    role: Mapped[Role] = mapped_column(String(24))

    __table_args__ = (CheckConstraint(role.in_(ROLES), name="ck_workspace_memberships_role"),)
