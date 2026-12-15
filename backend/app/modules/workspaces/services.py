"""Workspace membership changes within the caller's transaction."""

from dataclasses import dataclass
from uuid import UUID

from app.modules.identity.public import (
    IdentityConflict,
    LastOwnerRequired,
    Role,
    WorkspaceResourceNotFound,
    consume_invitation,
    invite,
    revoke_invitations,
)
from app.modules.workspaces import enrollment, repositories
from app.modules.workspaces.events import MembershipContext
from app.modules.workspaces.public import WorkspaceOperation
from app.platform.observability.recorder import current_recorder
from sqlalchemy.ext.asyncio import AsyncSession


@dataclass
class JoinOperation:
    """A signed-in account acquiring a new membership, recorded only after commit."""

    db: AsyncSession
    account_id: UUID
    joined: tuple[UUID, Role] | None = None


async def create_workspace(op: JoinOperation, name: str) -> UUID:
    """Create the workspace and its first owner together."""
    workspace_id = await repositories.create(op.db, name)
    repositories.add_member(op.db, workspace_id, op.account_id, Role.OWNER)
    op.joined = (workspace_id, Role.OWNER)
    return workspace_id


async def accept_invitation(op: JoinOperation, token: str) -> None:
    """Consume the grant atomically with the new membership."""
    grant = await consume_invitation(op.db, token, enrollment)
    if await repositories.membership(op.db, grant.workspace_id, op.account_id) is not None:
        raise IdentityConflict()
    repositories.add_member(op.db, grant.workspace_id, op.account_id, grant.role)
    op.joined = (grant.workspace_id, grant.role)


def issue_invitation(op: WorkspaceOperation, role: Role) -> str:
    """Scope an invitation to the authorized owner and workspace."""
    return invite(op.db, op.access.workspace_id, op.access.account_id, role)


async def change_membership(
    op: WorkspaceOperation,
    member_id: UUID,
    role: Role | None,
    expected_role: Role | None,
) -> None:
    """Change a member within the workspace locked by the administration operation."""
    db, workspace_id = op.db, op.access.workspace_id
    membership = await repositories.membership(db, workspace_id, member_id)
    if membership is None:
        raise WorkspaceResourceNotFound()

    if recorder := current_recorder():
        recorder.add_context(MembershipContext(member_id=str(membership.account_id)))

    # Compare under the same lock as the write so a promotion cannot bypass Owner review.
    if expected_role is not None and membership.role != expected_role:
        raise IdentityConflict()

    if membership.role == Role.OWNER and role != Role.OWNER:
        if not await repositories.has_other_owner(db, workspace_id, member_id):
            raise LastOwnerRequired()
        await revoke_invitations(db, workspace_id, member_id)

    if role is None:
        await db.delete(membership)
    else:
        membership.role = role
