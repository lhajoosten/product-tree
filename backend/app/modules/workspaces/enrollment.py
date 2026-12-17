"""Workspace decisions made inside account enrollment and session transactions."""

from uuid import UUID

from app.modules.authn.public import AuthenticationFailed, Invitation, WorkspaceView
from app.modules.identity.public import is_active
from app.modules.workspaces import repositories
from app.modules.workspaces.access import require_permission
from app.modules.workspaces.entities import Membership, Workspace
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

PERSONAL_WORKSPACE = "Personal workspace"


async def destination(db: AsyncSession, workspace_id: UUID | None) -> str:
    """Describe the destination after the issuer check."""
    if workspace_id is None:
        return PERSONAL_WORKSPACE
    workspace = await db.get(Workspace, workspace_id)
    if workspace is None:
        raise AuthenticationFailed()
    return workspace.name


async def visible(db: AsyncSession, account_id: UUID) -> list[WorkspaceView]:
    """List only current memberships in stable display order."""
    rows = await db.execute(
        select(Workspace.id, Workspace.name, Membership.role)
        .join(Membership, Workspace.id == Membership.workspace_id)
        .where(Membership.account_id == account_id)
        .order_by(Workspace.name, Workspace.id)
    )
    return [WorkspaceView(identifier, name, role) for identifier, name, role in rows]


async def check_inviter(db: AsyncSession, workspace_id: UUID, issuer_id: UUID) -> None:
    """Lock the workspace before checking the issuer and their current authority."""
    await db.get(Workspace, workspace_id, with_for_update=True)
    if not await is_active(db, issuer_id):
        raise AuthenticationFailed()
    membership = await repositories.MembershipReader(db).membership(workspace_id, issuer_id)
    if membership is None:
        raise AuthenticationFailed()
    require_permission(membership.role, "manage_members")


async def create_first(db: AsyncSession, account_id: UUID, name: str) -> None:
    """Bind the initial owner within the credential transaction."""
    workspace_id = await repositories.create(db, name)
    repositories.add_member(db, workspace_id, account_id, "owner")


async def enroll(db: AsyncSession, account_id: UUID, invitation: Invitation | None) -> None:
    """Bootstrap a personal workspace or join the one selected by the locked grant."""
    if invitation is None:
        await create_first(db, account_id, PERSONAL_WORKSPACE)
        return
    repositories.add_member(db, invitation.workspace_id, account_id, invitation.role)
