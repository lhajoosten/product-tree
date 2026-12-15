"""Workspace resources and role administration."""

from uuid import UUID

from app.modules.identity.dependencies import IdentityRoute
from app.modules.identity.http_errors import identity_responses
from app.modules.identity.public import (
    AuthenticationFailed,
    AuthenticationRequired,
    FreshAuthenticationRequired,
    IdentityConflict,
    LastOwnerRequired,
    PermissionDenied,
    RequestOriginRejected,
    Role,
    WorkspaceResourceNotFound,
)
from app.modules.identity.schemas import (
    GrantToken,
    WorkspaceSummary,
)
from app.modules.workspaces import repositories, services
from app.modules.workspaces.dependencies import (
    EditContent,
    Joining,
    ListMembers,
    ManageMembers,
    ReadContent,
)
from app.modules.workspaces.schemas import MemberSummary, WorkspaceName, WorkspaceRole
from app.platform.http.observability import operation
from fastapi import APIRouter

router = APIRouter(
    prefix="/workspaces",
    tags=["Workspaces"],
    route_class=IdentityRoute,
)
_RESOURCE = (AuthenticationRequired, WorkspaceResourceNotFound)
_WRITE = (*_RESOURCE, PermissionDenied, RequestOriginRejected)
_ADMIN = (*_WRITE, FreshAuthenticationRequired)
_MEMBER_ERRORS = identity_responses(*_ADMIN, LastOwnerRequired, IdentityConflict, validation=True)


@router.post(
    "/",
    dependencies=[operation("workspace.create")],
    status_code=201,
    responses=identity_responses(AuthenticationRequired, RequestOriginRejected, validation=True),
)
async def create_workspace(body: WorkspaceName, op: Joining) -> WorkspaceSummary:
    """Create an isolated workspace with the current user as Owner."""
    workspace_id = await services.create_workspace(op, body.name)
    return WorkspaceSummary(id=workspace_id, name=body.name, role=Role.OWNER)


@router.post(
    "/accept-invitation",
    dependencies=[operation("workspace.invitation.accept")],
    status_code=204,
    responses=identity_responses(
        AuthenticationRequired,
        RequestOriginRejected,
        AuthenticationFailed,
        IdentityConflict,
        PermissionDenied,
        validation=True,
    ),
)
async def accept_invitation(body: GrantToken, op: Joining) -> None:
    """Redeem an invitation for an existing signed-in account."""
    await services.accept_invitation(op, body.token)


@router.get(
    "/{workspace_id}",
    dependencies=[operation("workspace.read")],
    responses=identity_responses(*_RESOURCE, validation=True),
)
async def get_workspace(op: ReadContent) -> WorkspaceSummary:
    """Read workspace details only when the caller belongs to it."""
    access = op.access
    return WorkspaceSummary(id=access.workspace_id, name=access.workspace_name, role=access.role)


@router.patch(
    "/{workspace_id}",
    dependencies=[operation("workspace.rename")],
    responses=identity_responses(*_WRITE, validation=True),
)
async def rename_workspace(body: WorkspaceName, op: EditContent) -> WorkspaceSummary:
    """Update workspace content as an Owner or Editor."""
    await repositories.rename(op, body.name)
    return WorkspaceSummary(id=op.access.workspace_id, name=body.name, role=op.access.role)


@router.get(
    "/{workspace_id}/members",
    dependencies=[operation("workspace.members.list")],
    responses=identity_responses(*_RESOURCE, PermissionDenied, validation=True),
)
async def list_members(op: ListMembers) -> list[MemberSummary]:
    """List current members as a workspace Owner."""
    rows = await repositories.members(op)
    return [MemberSummary(id=identifier, name=name, role=role) for identifier, name, role in rows]


@router.post(
    "/{workspace_id}/invitations",
    dependencies=[operation("workspace.invitation.issue")],
    status_code=201,
    responses=identity_responses(*_ADMIN, validation=True),
)
async def issue_invitation(body: WorkspaceRole, op: ManageMembers) -> GrantToken:
    """Issue a role-scoped invitation with recent Owner verification."""
    return GrantToken(token=services.issue_invitation(op, body.role))


@router.patch(
    "/{workspace_id}/members/{member_id}",
    dependencies=[operation("workspace.member.update")],
    status_code=204,
    responses=_MEMBER_ERRORS,
)
async def update_member(
    member_id: UUID, body: WorkspaceRole, op: ManageMembers, expected_role: Role | None = None
) -> None:
    """Apply a new role under the workspace membership lock."""
    await services.change_membership(op, member_id, body.role, expected_role)


@router.delete(
    "/{workspace_id}/members/{member_id}",
    dependencies=[operation("workspace.member.remove")],
    status_code=204,
    responses=_MEMBER_ERRORS,
)
async def remove_member(
    member_id: UUID, op: ManageMembers, expected_role: Role | None = None
) -> None:
    """Remove membership and immediately deny further access to that workspace."""
    await services.change_membership(op, member_id, None, expected_role)
