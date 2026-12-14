"""Workspace resources and role administration."""

from uuid import UUID

from app.api.identity import Browser, Database, IdentityRoute, identity_responses, session_cookie
from app.core.database import transaction
from app.identity.access import (
    browser_session,
    change_membership,
    require_fresh,
    require_role,
    workspace_membership,
)
from app.identity.errors import (
    AuthenticationFailed,
    AuthenticationRequired,
    FreshAuthenticationRequired,
    IdentityConflict,
    LastOwnerRequired,
    PermissionDenied,
    RequestOriginRejected,
    WorkspaceResourceNotFound,
)
from app.identity.grants import current_grant, invite
from app.identity.models import Account, GrantKind, Membership, Role, Workspace
from app.identity.secrets import digest
from app.schemas.identity import (
    GrantToken,
    MemberSummary,
    WorkspaceName,
    WorkspaceRole,
    WorkspaceSummary,
)
from fastapi import APIRouter, Request
from sqlalchemy import select

router = APIRouter(
    prefix="/workspaces",
    tags=["Workspaces"],
    route_class=IdentityRoute,
)
_RESOURCE = (AuthenticationRequired, WorkspaceResourceNotFound)
_WRITE = (*_RESOURCE, PermissionDenied, RequestOriginRejected)
_ADMIN = (*_WRITE, FreshAuthenticationRequired)
_MEMBER_ERRORS = identity_responses(*_ADMIN, LastOwnerRequired, validation=True)


@router.post(
    "/",
    status_code=201,
    responses=identity_responses(AuthenticationRequired, RequestOriginRejected, validation=True),
)
async def create_workspace(
    body: WorkspaceName, request: Request, db: Database, config: Browser
) -> WorkspaceSummary:
    """Create an isolated workspace with the current user as Owner."""
    async with transaction(db):
        account, _ = await browser_session(db, request.cookies.get(session_cookie(config)))
        workspace = Workspace(name=body.name)
        db.add(workspace)
        await db.flush()
        db.add(Membership(workspace_id=workspace.id, account_id=account.id, role=Role.OWNER))
        return WorkspaceSummary(id=workspace.id, name=workspace.name, role=Role.OWNER)


@router.post(
    "/accept-invitation",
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
async def accept_invitation(
    body: GrantToken, request: Request, db: Database, config: Browser
) -> None:
    """Redeem an invitation for an existing signed-in account."""
    async with transaction(db):
        account, _ = await browser_session(db, request.cookies.get(session_cookie(config)))
        grant = await current_grant(db, digest(body.token))
        if grant.kind != GrantKind.INVITE or grant.workspace_id is None or grant.role is None:
            raise AuthenticationFailed()
        if await db.get(Membership, (grant.workspace_id, account.id)) is not None:
            raise IdentityConflict()
        db.add(Membership(workspace_id=grant.workspace_id, account_id=account.id, role=grant.role))
        await db.delete(grant)


@router.get("/{workspace_id}", responses=identity_responses(*_RESOURCE, validation=True))
async def get_workspace(
    workspace_id: UUID, request: Request, db: Database, config: Browser
) -> WorkspaceSummary:
    """Read workspace details only when the caller belongs to it."""
    async with transaction(db):
        account, _ = await browser_session(db, request.cookies.get(session_cookie(config)))
        workspace, member = await workspace_membership(db, workspace_id, account.id)
        return WorkspaceSummary(id=workspace.id, name=workspace.name, role=member.role)


@router.patch("/{workspace_id}", responses=identity_responses(*_WRITE, validation=True))
async def rename_workspace(
    workspace_id: UUID, body: WorkspaceName, request: Request, db: Database, config: Browser
) -> WorkspaceSummary:
    """Update workspace content as an Owner or Editor."""
    async with transaction(db):
        account, _ = await browser_session(db, request.cookies.get(session_cookie(config)))
        workspace, member = await workspace_membership(db, workspace_id, account.id, lock=True)
        require_role(member, Role.OWNER, Role.EDITOR)
        workspace.name = body.name
        return WorkspaceSummary(id=workspace.id, name=workspace.name, role=member.role)


@router.get(
    "/{workspace_id}/members",
    responses=identity_responses(*_RESOURCE, PermissionDenied, validation=True),
)
async def list_members(
    workspace_id: UUID, request: Request, db: Database, config: Browser
) -> list[MemberSummary]:
    """List current members as a workspace Owner."""
    async with transaction(db):
        account, _ = await browser_session(db, request.cookies.get(session_cookie(config)))
        _, member = await workspace_membership(db, workspace_id, account.id)
        require_role(member, Role.OWNER)
        rows = await db.execute(
            select(Account, Membership.role)
            .join(Membership, Membership.account_id == Account.id)
            .where(Membership.workspace_id == workspace_id)
            .order_by(Account.name, Account.id)
        )
        return [MemberSummary(id=user.id, name=user.name, role=role) for user, role in rows]


@router.post(
    "/{workspace_id}/invitations",
    status_code=201,
    responses=identity_responses(*_ADMIN, validation=True),
)
async def issue_invitation(
    workspace_id: UUID, body: WorkspaceRole, request: Request, db: Database, config: Browser
) -> GrantToken:
    """Issue a role-scoped invitation with recent Owner verification."""
    async with transaction(db):
        account, session = await browser_session(db, request.cookies.get(session_cookie(config)))
        _, member = await workspace_membership(db, workspace_id, account.id, lock=True)
        require_role(member, Role.OWNER)
        require_fresh(session)
        return GrantToken(token=invite(db, workspace_id, account.id, body.role))


@router.patch(
    "/{workspace_id}/members/{member_id}",
    status_code=204,
    responses=_MEMBER_ERRORS,
)
async def update_member(
    workspace_id: UUID,
    member_id: UUID,
    body: WorkspaceRole,
    request: Request,
    db: Database,
    config: Browser,
) -> None:
    """Apply a new role under the workspace membership lock."""
    async with transaction(db):
        account, session = await browser_session(db, request.cookies.get(session_cookie(config)))
        _, member = await workspace_membership(db, workspace_id, account.id, lock=True)
        require_role(member, Role.OWNER)
        require_fresh(session)
        await change_membership(db, workspace_id, member_id, body.role)


@router.delete(
    "/{workspace_id}/members/{member_id}",
    status_code=204,
    responses=_MEMBER_ERRORS,
)
async def remove_member(
    workspace_id: UUID, member_id: UUID, request: Request, db: Database, config: Browser
) -> None:
    """Remove membership and immediately deny further access to that workspace."""
    async with transaction(db):
        account, session = await browser_session(db, request.cookies.get(session_cookie(config)))
        _, member = await workspace_membership(db, workspace_id, account.id, lock=True)
        require_role(member, Role.OWNER)
        require_fresh(session)
        await change_membership(db, workspace_id, member_id, None)
