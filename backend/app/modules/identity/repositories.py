"""Account and browser session persistence."""

from uuid import UUID

from app.modules.identity.contracts import Principal
from app.modules.identity.entities import Account, Session
from app.modules.identity.exceptions import (
    AuthenticationFailed,
    AuthenticationRequired,
    FreshAuthenticationRequired,
)
from app.modules.identity.secrets import (
    FRESH_LIMIT,
    IDLE_LIMIT,
    SESSION_LIMIT,
    digest,
    issue_secret,
    now,
)
from app.platform.observability.recorder import record_authenticated_user
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import Subquery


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


def require_fresh(session: Principal) -> None:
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


async def verify_session(db: AsyncSession, token: str | None) -> Principal:
    """Refresh the session under lock without leaking either tracked entity."""
    account, session = await browser_session(db, token)
    return Principal(account.id, account.name, session.verified_at)


async def check_issuer(db: AsyncSession, issuer_id: UUID) -> None:
    """Read issuer status after the workspace lock without acquiring a second account lock."""
    issuer = await db.get(Account, issuer_id)
    if issuer is None or issuer.disabled_at is not None:
        raise AuthenticationFailed()


def account_directory() -> Subquery:
    """Project just member IDs and display names for a scoped membership join."""
    return select(Account.id, Account.name).subquery()


async def remove_session(db: AsyncSession, token: str) -> None:
    """Discard a previous cookie without acquiring its account lock."""
    await db.execute(delete(Session).where(Session.digest == digest(token)))
