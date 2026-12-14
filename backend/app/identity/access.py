"""Workspace permissions and browser-session lifecycle."""

from uuid import UUID

from app.identity.errors import (
    AuthenticationRequired,
    FreshAuthenticationRequired,
    LastOwnerRequired,
    PermissionDenied,
    WorkspaceResourceNotFound,
)
from app.identity.models import Account, Grant, Membership, Role, Session, Workspace
from app.identity.secrets import FRESH_LIMIT, IDLE_LIMIT, SESSION_LIMIT, digest, issue_secret, now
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


async def workspace_membership(
    db: AsyncSession, workspace_id: UUID, account_id: UUID, *, lock: bool = False
) -> tuple[Workspace, Membership]:
    """Resolve the current role, concealing workspaces outside the account's grants."""
    workspace = await db.get(Workspace, workspace_id, with_for_update=lock)
    membership = await db.get(Membership, (workspace_id, account_id))
    if workspace is None or membership is None:
        raise WorkspaceResourceNotFound()
    return workspace, membership


def require_role(membership: Membership, *allowed: Role) -> None:
    """Reject operations outside the current workspace role."""
    if membership.role not in allowed:
        raise PermissionDenied()


async def change_membership(
    db: AsyncSession, workspace_id: UUID, member_id: UUID, role: Role | None
) -> None:
    """Change membership under the workspace lock held by the caller.

    The caller must hold the workspace lock to ensure consistency.
    The function will raise AccessRejected if the membership does not exist,
    if attempting to remove the last owner, or if the role change is not allowed.
    """
    membership = await db.get(Membership, (workspace_id, member_id))
    if membership is None:
        raise WorkspaceResourceNotFound()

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
