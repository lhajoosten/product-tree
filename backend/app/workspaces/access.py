"""Workspace permissions and membership changes."""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from enum import Enum, auto
from uuid import UUID

from app.modules.identity.public import (
    IdentityConflict,
    LastOwnerRequired,
    PermissionDenied,
    Role,
    WorkspaceResourceNotFound,
    require_fresh,
    revoke_invitations,
    verify_session,
)
from app.platform.database import transaction
from app.platform.observability.recorder import current_recorder
from app.workspaces.events import MembershipContext, observe_authorization, record_workspace
from app.workspaces.models import Membership, Workspace
from pydantic import BaseModel, ConfigDict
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


def require_permission(role: Role, permission: WorkspacePermission) -> None:
    """Reject any role without an explicit grant for the requested capability."""
    if role not in _ALLOWED_ROLES.get(permission, ()):
        raise PermissionDenied()


class WorkspaceAccess(BaseModel):
    """Verified scope at the start of one operation. Never cache across requests."""

    model_config = ConfigDict(frozen=True, strict=True, extra="forbid")

    account_id: UUID
    workspace_id: UUID
    workspace_name: str
    role: Role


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


async def change_membership(
    db: AsyncSession,
    access: WorkspaceAccess,
    member_id: UUID,
    role: Role | None,
    expected_role: Role | None,
) -> None:
    """Change a member within the workspace locked by the administration operation."""
    workspace_id = access.workspace_id
    membership = await db.get(Membership, (workspace_id, member_id))
    if membership is None:
        raise WorkspaceResourceNotFound()

    if recorder := current_recorder():
        recorder.add_context(MembershipContext(member_id=str(membership.account_id)))

    # Compare under the same lock as the write so a promotion cannot bypass Owner review.
    if expected_role is not None and membership.role != expected_role:
        raise IdentityConflict()

    if membership.role == Role.OWNER and role != Role.OWNER:
        another_owner = await db.scalar(
            select(Membership.account_id)
            .where(
                Membership.workspace_id == workspace_id,
                Membership.role == Role.OWNER,
                Membership.account_id != member_id,
            )
            .limit(1)
        )
        if another_owner is None:
            raise LastOwnerRequired()
        await revoke_invitations(db, workspace_id, member_id)

    if role is None:
        await db.delete(membership)
    else:
        membership.role = role
