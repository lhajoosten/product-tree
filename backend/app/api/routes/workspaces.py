"""Workspace resources and role administration."""

from uuid import UUID

from app.modules.identity.dependencies import Database, IdentityRoute, SessionToken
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
    account_directory,
    consume_invitation,
    invite,
    verify_session,
)
from app.modules.identity.schemas import (
    GrantToken,
    WorkspaceSummary,
)
from app.platform.database import transaction
from app.platform.http.observability import operation
from app.schemas.workspaces import MemberSummary, WorkspaceName, WorkspaceRole
from app.workspaces import enrollment
from app.workspaces.access import (
    WorkspacePermission,
    change_membership,
    workspace_operation,
)
from app.workspaces.events import record_workspace
from app.workspaces.models import Membership, Workspace
from fastapi import APIRouter
from sqlalchemy import select, update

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
async def create_workspace(
    body: WorkspaceName, db: Database, token: SessionToken
) -> WorkspaceSummary:
    """Create an isolated workspace with the current user as Owner."""
    async with transaction(db):
        account = await verify_session(db, token)
        workspace = Workspace(name=body.name)
        db.add(workspace)
        await db.flush()
        db.add(Membership(workspace_id=workspace.id, account_id=account.id, role=Role.OWNER))
        summary = WorkspaceSummary(id=workspace.id, name=workspace.name, role=Role.OWNER)
    record_workspace(summary.id, summary.role)
    return summary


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
async def accept_invitation(body: GrantToken, db: Database, token: SessionToken) -> None:
    """Redeem an invitation for an existing signed-in account."""
    async with transaction(db):
        account = await verify_session(db, token)
        grant = await consume_invitation(db, body.token, enrollment)
        if await db.get(Membership, (grant.workspace_id, account.id)) is not None:
            raise IdentityConflict()
        db.add(Membership(workspace_id=grant.workspace_id, account_id=account.id, role=grant.role))
        workspace_id, role = grant.workspace_id, grant.role
    record_workspace(workspace_id, role)


@router.get(
    "/{workspace_id}",
    dependencies=[operation("workspace.read")],
    responses=identity_responses(*_RESOURCE, validation=True),
)
async def get_workspace(workspace_id: UUID, db: Database, token: SessionToken) -> WorkspaceSummary:
    """Read workspace details only when the caller belongs to it."""
    async with workspace_operation(
        db, token, workspace_id, WorkspacePermission.READ_CONTENT
    ) as access:
        return WorkspaceSummary(
            id=access.workspace_id, name=access.workspace_name, role=access.role
        )


@router.patch(
    "/{workspace_id}",
    dependencies=[operation("workspace.rename")],
    responses=identity_responses(*_WRITE, validation=True),
)
async def rename_workspace(
    workspace_id: UUID, body: WorkspaceName, db: Database, token: SessionToken
) -> WorkspaceSummary:
    """Update workspace content as an Owner or Editor."""
    async with workspace_operation(
        db, token, workspace_id, WorkspacePermission.EDIT_CONTENT
    ) as access:
        await db.execute(
            update(Workspace).where(Workspace.id == access.workspace_id).values(name=body.name)
        )
        return WorkspaceSummary(id=access.workspace_id, name=body.name, role=access.role)


@router.get(
    "/{workspace_id}/members",
    dependencies=[operation("workspace.members.list")],
    responses=identity_responses(*_RESOURCE, PermissionDenied, validation=True),
)
async def list_members(
    workspace_id: UUID, db: Database, token: SessionToken
) -> list[MemberSummary]:
    """List current members as a workspace Owner."""
    async with workspace_operation(
        db, token, workspace_id, WorkspacePermission.LIST_MEMBERS
    ) as access:
        accounts = account_directory()
        rows = await db.execute(
            select(accounts.c.id, accounts.c.name, Membership.role)
            .join(Membership, Membership.account_id == accounts.c.id)
            .where(Membership.workspace_id == access.workspace_id)
            .order_by(accounts.c.name, accounts.c.id)
        )
        return [
            MemberSummary(id=identifier, name=name, role=role) for identifier, name, role in rows
        ]


@router.post(
    "/{workspace_id}/invitations",
    dependencies=[operation("workspace.invitation.issue")],
    status_code=201,
    responses=identity_responses(*_ADMIN, validation=True),
)
async def issue_invitation(
    workspace_id: UUID, body: WorkspaceRole, db: Database, token: SessionToken
) -> GrantToken:
    """Issue a role-scoped invitation with recent Owner verification."""
    async with workspace_operation(
        db, token, workspace_id, WorkspacePermission.MANAGE_MEMBERS
    ) as access:
        return GrantToken(token=invite(db, access.workspace_id, access.account_id, body.role))


@router.patch(
    "/{workspace_id}/members/{member_id}",
    dependencies=[operation("workspace.member.update")],
    status_code=204,
    responses=_MEMBER_ERRORS,
)
async def update_member(
    workspace_id: UUID,
    member_id: UUID,
    body: WorkspaceRole,
    db: Database,
    token: SessionToken,
    expected_role: Role | None = None,
) -> None:
    """Apply a new role under the workspace membership lock."""
    async with workspace_operation(
        db, token, workspace_id, WorkspacePermission.MANAGE_MEMBERS
    ) as access:
        await change_membership(db, access, member_id, body.role, expected_role)


@router.delete(
    "/{workspace_id}/members/{member_id}",
    dependencies=[operation("workspace.member.remove")],
    status_code=204,
    responses=_MEMBER_ERRORS,
)
async def remove_member(
    workspace_id: UUID,
    member_id: UUID,
    db: Database,
    token: SessionToken,
    expected_role: Role | None = None,
) -> None:
    """Remove membership and immediately deny further access to that workspace."""
    async with workspace_operation(
        db, token, workspace_id, WorkspacePermission.MANAGE_MEMBERS
    ) as access:
        await change_membership(db, access, member_id, None, expected_role)
