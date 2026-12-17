"""Owner-only invitation management, with delivery outside workspace locks."""

from uuid import UUID

from app.modules.authn.public import (
    AuthenticationRateLimited,
    InvitationDirectory,
    pending_invitations,
    queue_invitation,
    remove_invitation,
)
from app.modules.identity.public import IdentityConflict
from app.modules.workspaces.dependencies import InvitationOrigin, ListMembers, ManageMembers
from app.modules.workspaces.schemas import WorkspaceRole
from app.platform.exceptions import raises
from app.platform.http.database import RequestDatabase
from app.platform.http.observability import operation
from fastapi import APIRouter, BackgroundTasks
from pydantic import EmailStr, Field


class EmailInvitation(WorkspaceRole, extra="forbid"):
    """Owners choose a role and recipient, never an account ID."""

    email: EmailStr = Field(max_length=254)


def invitation_routes(router: APIRouter) -> None:
    """Apply the same owner checks as the member directory and role changes."""
    path = "/{workspace_id}/email-invitations"

    @router.get(path, dependencies=[operation("workspace.invitation.list")])
    async def list_invitations(op: ListMembers) -> InvitationDirectory:
        """Show active deliveries without exposing links or account existence."""
        return await pending_invitations(op.db, op.access.workspace_id)

    @router.post(path, status_code=202, dependencies=[operation("workspace.invitation.send")])
    @raises(AuthenticationRateLimited, IdentityConflict)
    async def send_invitation(
        body: EmailInvitation,
        op: ManageMembers,
        origin: InvitationOrigin,
        database: RequestDatabase,
        tasks: BackgroundTasks,
    ) -> None:
        """Schedule after committing the addressed grant."""
        message = await queue_invitation(
            op.db, op.access.workspace_id, op.access.account_id, body.email, body.role
        )
        tasks.add_task(message.deliver, database.sessions, origin)

    @router.post(
        path + "/{invitation_id}/resend",
        status_code=202,
        dependencies=[operation("workspace.invitation.resend")],
    )
    @raises(AuthenticationRateLimited, IdentityConflict)
    async def resend_invitation(
        invitation_id: UUID,
        op: ManageMembers,
        origin: InvitationOrigin,
        database: RequestDatabase,
        tasks: BackgroundTasks,
    ) -> None:
        """Rotate the link under the current owner's authority."""
        email, role = await remove_invitation(op.db, op.access.workspace_id, invitation_id)
        message = await queue_invitation(
            op.db, op.access.workspace_id, op.access.account_id, email, role
        )
        tasks.add_task(message.deliver, database.sessions, origin)

    @router.delete(
        path + "/{invitation_id}",
        status_code=204,
        dependencies=[operation("workspace.invitation.revoke")],
    )
    @raises(IdentityConflict)
    async def revoke_invitation(invitation_id: UUID, op: ManageMembers) -> None:
        """Revoke this link and any unfinished enrollment."""
        await remove_invitation(op.db, op.access.workspace_id, invitation_id)
