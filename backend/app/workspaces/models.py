"""Workspace records for the legacy workspace operations."""

from uuid import UUID, uuid4

from app.modules.identity.public import Role
from app.platform.database import Base
from sqlalchemy import Enum, ForeignKey, String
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
    role: Mapped[Role] = mapped_column(Enum(Role, native_enum=False, create_constraint=True))
