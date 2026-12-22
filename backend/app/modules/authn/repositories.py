"""Credential, grant and browser session persistence."""

from uuid import UUID

from app.modules.authn.contracts import CeremonyKind
from app.modules.authn.entities import Ceremony, Grant, Passkey, Session
from app.modules.authn.exceptions import (
    AuthenticationFailed,
    AuthenticationRequired,
    FreshAuthenticationRequired,
)
from app.modules.authn.secrets import (
    FRESH_LIMIT,
    IDLE_LIMIT,
    SESSION_LIMIT,
    digest,
    issue_secret,
    now,
)
from app.modules.identity.public import (
    AccountInfo,
    Principal,
    lock_account,
)
from app.platform.observability.recorder import record_authenticated_user
from app.platform.persistence import Reader, Writer
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession


class AuthenticationReader(Reader):
    """Fetch only the identifiers required before account locking."""

    async def session_owner(self, key: bytes) -> UUID:
        """Resolve the digest before acquiring the account and session locks."""
        return await self._required(
            select(Session.account_id).where(Session.digest == key), AuthenticationRequired
        )

    async def credential_owner(self, identifier: bytes) -> UUID:
        """Look up credential ownership before serializing authentication."""
        return await self._required(
            select(Passkey.account_id).where(Passkey.id == identifier), AuthenticationFailed
        )

    async def credential_ids(self, account_id: UUID) -> list[bytes]:
        """Restrict the challenge to the signed-in account."""
        return await self._list(select(Passkey.id).where(Passkey.account_id == account_id))

    async def credential(self, identifier: bytes) -> Passkey | None:
        """Read the credential again under the account lock."""
        return await self._session.get(Passkey, identifier)

    async def grant(self, key: bytes) -> Grant | None:
        """Inspect the grant to determine which resource must be locked first."""
        return await self._session.get(Grant, key)


class AuthenticationWriter(AuthenticationReader, Writer):
    """Use the caller's transaction for locking and staging identity records."""

    async def lock_session(self, key: bytes) -> Session | None:
        """Read the current session after serializing on the account."""
        return await self._session.get(Session, key, with_for_update=True)

    async def lock_grant(self, key: bytes) -> Grant | None:
        """Refresh the earlier unlocked read after waiting for the resource lock."""
        return await self._session.get(Grant, key, with_for_update=True, populate_existing=True)

    async def take_ceremony(self, identifier: UUID, kind: CeremonyKind) -> Ceremony | None:
        """Atomically consume the challenge once."""
        result = await self._session.scalars(
            delete(Ceremony)
            .where(Ceremony.id == identifier, Ceremony.kind == kind)
            .returning(Ceremony)
        )
        return result.one_or_none()

    def stage(self, record: Grant | Passkey | Session | Ceremony) -> None:
        """Stage a record constructed by the owning identity operation."""
        self._add(record)

    async def discard(self, record: Grant | Session) -> None:
        """Remove a consumed grant or invalidated session."""
        await self._delete(record)

    async def revoke_sessions(self, account_id: UUID) -> None:
        """Revoke every session on recovery or deactivation."""
        await self._session.execute(delete(Session).where(Session.account_id == account_id))


async def active_account(db: AsyncSession, account_id: UUID) -> AccountInfo:
    """Require a live account while retaining the lock."""
    account = await lock_account(db, account_id)
    if account is None or account.disabled_at is not None:
        raise AuthenticationRequired()
    return account


async def browser_session(db: AsyncSession, token: str | None) -> tuple[AccountInfo, Session]:
    """Serialize session use with account-wide revocation and individual logout.

    Browser sessions are validated against account-wide revocation and individual logout.
    """
    if token is None:
        raise AuthenticationRequired()
    key = digest(token)
    writer = AuthenticationWriter(db)
    account_id = await writer.session_owner(key)

    account = await active_account(db, account_id)
    session = await writer.lock_session(key)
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


def rotate_session(session: Session) -> str:
    """Keep the management ID and absolute lifetime while rotating the cookie."""
    token, session.digest = issue_secret()
    session.verified_at = now()
    session.last_seen_at = session.verified_at
    return token


def create_session(db: AsyncSession, account_id: UUID, device: str) -> str:
    """Issue a new browser session after a valid assertion."""
    token, key = issue_secret()
    timestamp = now()
    AuthenticationWriter(db).stage(
        Session(
            digest=key,
            device=device,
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


async def verified_session_binding(db: AsyncSession, token: str | None) -> tuple[UUID, UUID]:
    """Return only account and stable session IDs after checking the live session."""
    account, session = await browser_session(db, token)
    return account.id, session.management_id


async def remove_session(db: AsyncSession, token: str) -> None:
    """Discard a previous cookie without acquiring its account lock."""
    await db.execute(delete(Session).where(Session.digest == digest(token)))
