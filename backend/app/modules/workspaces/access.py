"""Workspace permissions and membership changes."""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from uuid import UUID

from app.modules.authn.public import require_fresh, verify_session
from app.modules.authz.public import PermissionDenied, Role, WorkspacePermission, allows
from app.modules.workspaces.entities import Membership, Workspace
from app.modules.workspaces.events import observe_authorization, record_workspace
from app.modules.workspaces.exceptions import WorkspaceResourceNotFound
from app.modules.workspaces.public import WorkspaceAccess
from app.platform.database import transaction
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


def require_permission(role: Role, permission: WorkspacePermission) -> None:
    """Reject any role without an explicit grant for the requested capability."""
    if not allows(role, permission):
        raise PermissionDenied()


@asynccontextmanager
async def workspace_operation(
    db: AsyncSession,
    token: str | None,
    workspace_id: UUID,
    permission: WorkspacePermission,
    *,
    lock_workspace: bool = False,
) -> AsyncGenerator[WorkspaceAccess]:
    """Keep verification, session refresh and the protected work in one transaction."""
    async with transaction(db):
        account = await verify_session(db, token)
        query = select(Workspace.name).where(Workspace.id == workspace_id)
        if lock_workspace or permission in ("edit_content", "manage_members"):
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
            if permission == "manage_members":
                require_fresh(account)
        yield WorkspaceAccess(
            account_id=account.id, workspace_id=workspace_id, workspace_name=name, role=role
        )
