"""Workspace permissions and browser-session lifecycle."""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from enum import Enum, auto
from uuid import UUID

from app.identity.errors import (
    AuthenticationRequired,
    FreshAuthenticationRequired,
    IdentityConflict,
    LastOwnerRequired,
    PermissionDenied,
    WorkspaceResourceNotFound,
)
from app.identity.events import MembershipContext, observe_authorization, record_workspace
from app.identity.models import Account, Grant, Membership, Role, Session, Workspace
from app.identity.secrets import FRESH_LIMIT, IDLE_LIMIT, SESSION_LIMIT, digest, issue_secret, now
from app.platform.database import transaction
from app.platform.observability.recorder import current_recorder, record_authenticated_user
from pydantic import BaseModel, ConfigDict
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession


async def active_account(db: AsyncSession, account_id: UUID) -> Account:
    """Lock the account before changing its credentials or sessions."""
    account = await db.get(Account, account_id, with_for_update=True)
    if account is None or account.disabled_at is not None:
        raise AuthenticationRequired()
    return account


async def browser_session(db: AsyncSession, token: str | None) -> tuple[Account, Session]:
    """Serialize session use with account-wide revocation and individual logout.

    Browser sessions are validated against account-wide revocation and individual logout.
    """
    if token is None:
        raise AuthenticationRequired()
    key = digest(token)
    account_id = await db.scalar(select(Session.account_id).where(Session.digest == key))
    if account_id is None:
        raise AuthenticationRequired()

    account = await active_account(db, account_id)
    session = await db.get(Session, key, with_for_update=True)
    timestamp = now()
    if (
        session is None
        or timestamp >= session.created_at + SESSION_LIMIT
        or timestamp >= session.last_seen_at + IDLE_LIMIT
    ):
        raise AuthenticationRequired()
    record_authenticated_user(account.id, "session")
    session.last_seen_at = timestamp
    return account, session


def require_fresh(session: Session) -> None:
    """Gate sensitive operations on recent passkey verification."""
    if now() >= session.verified_at + FRESH_LIMIT:
        raise FreshAuthenticationRequired()


def create_session(db: AsyncSession, account_id: UUID) -> str:
    """Issue a new browser session after a valid assertion."""
    token, key = issue_secret()
    timestamp = now()
    db.add(
        Session(
            digest=key,
            account_id=account_id,
            created_at=timestamp,
            last_seen_at=timestamp,
            verified_at=timestamp,
        )
    )
    return token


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
        account, session = await browser_session(db, token)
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
                require_fresh(session)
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
        await db.execute(
            delete(Grant).where(Grant.workspace_id == workspace_id, Grant.issuer_id == member_id)
        )

    if role is None:
        await db.delete(membership)
    else:
        membership.role = role
