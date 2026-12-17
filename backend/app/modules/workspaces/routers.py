"""Workspace resources and role administration."""

from uuid import UUID

from app.modules.authn.dependencies import IdentityRoute
from app.modules.authn.public import AuthenticationFailed
from app.modules.authn.schemas import GrantToken, WorkspaceSummary
from app.modules.authz.public import PermissionDenied, Role
from app.modules.identity.public import IdentityConflict
from app.modules.workspaces import services
from app.modules.workspaces.dependencies import (
    AdministerMembers,
    EditWorkspace,
    Joining,
    ReadDirectory,
    ReadWorkspace,
)
from app.modules.workspaces.exceptions import LastOwnerRequired, WorkspaceResourceNotFound
from app.modules.workspaces.invitation_routes import invitation_routes
from app.modules.workspaces.schemas import MemberSummary, WorkspaceName, WorkspaceRole
from app.platform.exceptions import raises
from app.platform.http.observability import operation
from fastapi import APIRouter


def workspace_router() -> APIRouter:
    """Build fresh route contracts for each application."""
    router = APIRouter(
        prefix="/workspaces",
        tags=["Workspaces"],
        route_class=IdentityRoute,
    )

    @router.post(
        "/",
        dependencies=[operation("workspace.create")],
        status_code=201,
    )
    async def create_workspace(body: WorkspaceName, op: Joining) -> WorkspaceSummary:
        """Create an isolated workspace with the current user as Owner."""
        workspace_id = await services.create_workspace(op, body.name)
        return WorkspaceSummary(id=workspace_id, name=body.name, role="owner")

    @router.post(
        "/accept-invitation",
        dependencies=[operation("workspace.invitation.accept")],
        status_code=204,
    )
    @raises(AuthenticationFailed, IdentityConflict, PermissionDenied)
    async def accept_invitation(body: GrantToken, op: Joining) -> None:
        """Redeem an invitation for an existing signed-in account."""
        await services.accept_invitation(op, body.token)

    @router.get(
        "/{workspace_id}",
        dependencies=[operation("workspace.read")],
    )
    async def get_workspace(op: ReadWorkspace) -> WorkspaceSummary:
        """Read workspace details only when the caller belongs to it."""
        access = op.access
        return WorkspaceSummary(
            id=access.workspace_id, name=access.workspace_name, role=access.role
        )

    @router.patch(
        "/{workspace_id}",
        dependencies=[operation("workspace.rename")],
    )
    async def rename_workspace(body: WorkspaceName, op: EditWorkspace) -> WorkspaceSummary:
        """Update workspace content as an Owner or Editor."""
        await op.rename(body.name)
        return WorkspaceSummary(id=op.access.workspace_id, name=body.name, role=op.access.role)

    @router.get(
        "/{workspace_id}/members",
        dependencies=[operation("workspace.members.list")],
    )
    async def list_members(op: ReadDirectory) -> list[MemberSummary]:
        """List current members as a workspace Owner."""
        rows = await op.members()
        return [
            MemberSummary(id=identifier, name=name, role=role) for identifier, name, role in rows
        ]

    @router.post(
        "/{workspace_id}/invitations",
        dependencies=[operation("workspace.invitation.issue")],
        status_code=201,
    )
    @raises(IdentityConflict)
    async def issue_invitation(body: WorkspaceRole, op: AdministerMembers) -> GrantToken:
        """Issue a role-scoped invitation with recent Owner verification."""
        return GrantToken(token=op.issue_invitation(body.role))

    @router.patch(
        "/{workspace_id}/members/{member_id}",
        dependencies=[operation("workspace.member.update")],
        status_code=204,
    )
    @raises(WorkspaceResourceNotFound, LastOwnerRequired, IdentityConflict)
    async def update_member(
        member_id: UUID,
        body: WorkspaceRole,
        op: AdministerMembers,
        expected_role: Role | None = None,
    ) -> None:
        """Apply a new role under the workspace membership lock."""
        await services.change_membership(op, member_id, body.role, expected_role)

    @router.delete(
        "/{workspace_id}/members/{member_id}",
        dependencies=[operation("workspace.member.remove")],
        status_code=204,
    )
    @raises(WorkspaceResourceNotFound, LastOwnerRequired, IdentityConflict)
    async def remove_member(
        member_id: UUID, op: AdministerMembers, expected_role: Role | None = None
    ) -> None:
        """Remove membership and immediately deny further access to that workspace."""
        await services.change_membership(op, member_id, None, expected_role)

    invitation_routes(router)
    return router
