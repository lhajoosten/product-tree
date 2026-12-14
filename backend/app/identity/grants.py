"""One-time grants and operator account lifecycle operations."""

from datetime import timedelta
from uuid import UUID

from app.identity.access import AccessRejected, Rejection, active_account, require_role
from app.identity.models import Account, Grant, GrantKind, Membership, Role, Session, Workspace
from app.identity.secrets import BOOTSTRAP_LIMIT, INVITE_LIMIT, RECOVERY_LIMIT, issue_secret, now
from sqlalchemy import delete, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

_BOOTSTRAP_LOCK = 693425182845
_MAX_CEREMONIES_PER_GRANT = 8


async def require_empty_installation(db: AsyncSession) -> None:
    """Serialize first-account issuance and redemption across application workers."""
    await db.execute(text(f"SELECT pg_advisory_xact_lock({_BOOTSTRAP_LOCK})"))
    if await db.scalar(select(Account.id).limit(1)) is not None:
        raise AccessRejected(Rejection.CONFLICT)


def _grant(db: AsyncSession, kind: GrantKind, lifetime: timedelta, **scope: object) -> str:
    token, key = issue_secret()
    db.add(Grant(digest=key, kind=kind, expires_at=now() + lifetime, **scope))
    return token


async def bootstrap(db: AsyncSession) -> str:
    """Replace any pending first-owner grant for an empty installation."""
    await require_empty_installation(db)
    await db.execute(delete(Grant).where(Grant.kind == GrantKind.BOOTSTRAP))
    return _grant(db, GrantKind.BOOTSTRAP, BOOTSTRAP_LIMIT)


def invite(db: AsyncSession, workspace_id: UUID, issuer_id: UUID, role: Role) -> str:
    """Issue a workspace-scoped invitation under the owner's grant."""
    return _grant(
        db,
        GrantKind.INVITE,
        INVITE_LIMIT,
        workspace_id=workspace_id,
        issuer_id=issuer_id,
        role=role,
    )


async def issue_recovery(db: AsyncSession, account_id: UUID, notification_address: str) -> str:
    """Issue a replacement grant after the operator has verified the account owner."""
    await active_account(db, account_id)
    await db.execute(
        delete(Grant).where(Grant.account_id == account_id, Grant.kind == GrantKind.RECOVERY)
    )
    return _grant(
        db,
        GrantKind.RECOVERY,
        RECOVERY_LIMIT,
        account_id=account_id,
        notification_address=notification_address,
    )


async def current_grant(db: AsyncSession, key: bytes, *, start_ceremony: bool = False) -> Grant:
    """Check grant scope and expiry under a consistent account-to-workspace lock order.

    Raises AccessRejected with Rejection.INVALID if the grant is not found or has expired.
    Raises AccessRejected with Rejection.RATE_LIMITED if the grant has exceeded the maximum allowed ceremonies.
    The `key` parameter specifies the grant key.
    The `start_ceremony` parameter indicates whether to increment the ceremony attempt count.
    """
    grant = await db.get(Grant, key)
    if grant is None:
        raise AccessRejected(Rejection.INVALID)
    if grant.kind == GrantKind.BOOTSTRAP:
        await require_empty_installation(db)
    elif grant.kind == GrantKind.RECOVERY and grant.account_id is not None:
        await active_account(db, grant.account_id)
    elif grant.kind == GrantKind.INVITE:
        await _check_inviter(db, grant)

    grant = await db.get(Grant, key, with_for_update=True, populate_existing=True)
    if grant is None or now() >= grant.expires_at:
        raise AccessRejected(Rejection.INVALID)
    if start_ceremony:
        if grant.attempts >= _MAX_CEREMONIES_PER_GRANT:
            raise AccessRejected(Rejection.RATE_LIMITED)
        grant.attempts += 1
    return grant


async def _check_inviter(db: AsyncSession, grant: Grant) -> None:
    """Verify the inviter's authority for an invite grant.

    Raises AccessRejected with Rejection.INVALID if the inviter is not authorized or the grant is malformed.
    The `db` parameter is the database session.
    The `grant` parameter is the invite grant to check.
    """
    if grant.issuer_id is None or grant.workspace_id is None:
        raise AccessRejected(Rejection.INVALID)
    # The issuer's authority is checked again after locking the workspace.
    await db.get(Workspace, grant.workspace_id, with_for_update=True)
    issuer = await db.get(Account, grant.issuer_id)
    if issuer is None or issuer.disabled_at is not None:
        raise AccessRejected(Rejection.INVALID)
    membership = await db.get(Membership, (grant.workspace_id, grant.issuer_id))
    if membership is None:
        raise AccessRejected(Rejection.INVALID)
    require_role(membership, Role.OWNER)


async def deactivate(db: AsyncSession, account_id: UUID) -> None:
    """Disable the account without removing workspace ownership or work."""
    account = await active_account(db, account_id)
    account.disabled_at = now()
    await db.execute(delete(Session).where(Session.account_id == account_id))
    await db.execute(
        delete(Grant).where(or_(Grant.account_id == account_id, Grant.issuer_id == account_id))
    )


async def restore(db: AsyncSession, account_id: UUID) -> None:
    """Restore a suspended account after the operator revalidates the owner."""
    account = await db.get(Account, account_id, with_for_update=True)
    if account is None or account.disabled_at is None:
        raise AccessRejected(Rejection.INVALID)
    account.disabled_at = None
