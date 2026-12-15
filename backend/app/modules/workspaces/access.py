"""Workspace permissions and membership changes."""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from enum import Enum, auto
from uuid import UUID

from app.modules.identity.public import (
    PermissionDenied,
    Role,
    WorkspaceResourceNotFound,
    require_fresh,
    verify_session,
)
from app.modules.workspaces.entities import Membership, Workspace
from app.modules.workspaces.events import observe_authorization, record_workspace
from app.modules.workspaces.public import WorkspaceAccess
from app.platform.database import transaction
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


class WorkspacePermission(Enum):
    """Capabilities implemented by workspace operations."""

    READ_CONTENT = auto()
    EDIT_CONTENT = auto()
    LIST_MEMBERS = auto()
    MANAGE_MEMBERS = auto()


_ALLOWED_ROLES = {
    WorkspacePermission.READ_CONTENT: (Role.OWNER, Role.EDITOR, Role.VIEWER),
    WorkspacePermission.EDIT_CONTENT: (Role.OWNER, Role.EDITOR),
    WorkspacePermission.LIST_MEMBERS: (Role.OWNER,),
    WorkspacePermission.MANAGE_MEMBERS: (Role.OWNER,),
}


def permission_can_be_denied(permission: WorkspacePermission) -> bool:
    """Whether a current workspace member can lack this permission."""
    return any(role not in _ALLOWED_ROLES[permission] for role in Role)


def require_permission(role: Role, permission: WorkspacePermission) -> None:
    """Reject any role without an explicit grant for the requested capability."""
    if role not in _ALLOWED_ROLES.get(permission, ()):
        raise PermissionDenied()


@asynccontextmanager
async def workspace_operation(
    db: AsyncSession, token: str | None, workspace_id: UUID, permission: WorkspacePermission
) -> AsyncGenerator[WorkspaceAccess]:
    """Keep verification, session refresh and the protected work in one transaction."""
    async with transaction(db):
        account = await verify_session(db, token)
        query = select(Workspace.name).where(Workspace.id == workspace_id)
        if permission in (WorkspacePermission.EDIT_CONTENT, WorkspacePermission.MANAGE_MEMBERS):
            query = query.with_for_update()
        name = await db.scalar(query)
        # Read the current role in a separate statement after any wait for a writer.
        role = await db.scalar(
            select(Membership.role).where(
                Membership.workspace_id == workspace_id, Membership.account_id == account.id
            )
        )
        with observe_authorization(permission):
            if name is None or role is None:
                raise WorkspaceResourceNotFound()
            record_workspace(workspace_id, role)
            require_permission(role, permission)
            if permission is WorkspacePermission.MANAGE_MEMBERS:
                require_fresh(account)
        yield WorkspaceAccess(
            account_id=account.id, workspace_id=workspace_id, workspace_name=name, role=role
        )
