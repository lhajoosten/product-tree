"""Verified workspace scope shared with protected business operations."""

from dataclasses import dataclass
from uuid import UUID

from app.modules.authn.public import configured_browser_identity, verified_session_binding
from app.modules.authz.public import Role
from app.modules.workspaces.entities import Membership, Workspace
from app.modules.workspaces.exceptions import LastOwnerRequired as LastOwnerRequired
from app.modules.workspaces.exceptions import WorkspaceResourceNotFound as WorkspaceResourceNotFound
from app.platform.config import settings
from pydantic import BaseModel, ConfigDict
from sqlalchemy import ColumnElement, select
from sqlalchemy.ext.asyncio import AsyncSession


class WorkspaceAccess(BaseModel):
    """Verified scope at the start of one operation. Never cache across requests."""

    model_config = ConfigDict(frozen=True, strict=True, extra="forbid")

    account_id: UUID
    workspace_id: UUID
    workspace_name: str
    role: Role


@dataclass(frozen=True)
class WorkspaceOperation:
    """The database session and verified scope of a single protected request."""

    db: AsyncSession
    access: WorkspaceAccess


async def member_role(op: WorkspaceOperation, member_id: UUID) -> Role | None:
    """Check a target membership under the workspace administration lock."""
    return await op.db.scalar(
        select(Membership.role).where(
            Membership.workspace_id == op.access.workspace_id, Membership.account_id == member_id
        )
    )


def member_exists(workspace_id: UUID, account_id: UUID) -> ColumnElement[bool]:
    """Build an atomic membership predicate for a caller-scoped query."""
    return (
        select(Membership.account_id)
        .where(Membership.workspace_id == workspace_id, Membership.account_id == account_id)
        .exists()
    )


async def current_session_binding(op: WorkspaceOperation, token: str) -> UUID:
    """Verify that a live session belongs to this already authorized actor."""
    account, session = await verified_session_binding(op.db, token)
    if account != op.access.account_id:
        raise WorkspaceResourceNotFound()
    return session


def browser_origin() -> str | None:
    """Return the validated application browser origin, if available."""
    browser = configured_browser_identity(settings)
    return browser.origin if browser is not None else None


async def lock_workspace(op: WorkspaceOperation) -> None:
    """Serialize a scoped operation with membership changes."""
    await op.db.execute(
        select(Workspace.id).where(Workspace.id == op.access.workspace_id).with_for_update()
    )
