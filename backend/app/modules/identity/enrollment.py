"""Atomic enrollment and replacement of a password plus authenticator."""

from base64 import b32encode
from dataclasses import dataclass, field
from secrets import token_bytes
from uuid import UUID, uuid4

from app.modules.identity.attempts import limit_attempts
from app.modules.identity.contracts import Principal
from app.modules.identity.entities import (
    Passkey,
    PasswordMethod,
    PendingAuthenticator,
    VerifiedEmail,
)
from app.modules.identity.exceptions import (
    AuthenticationFailed,
    AuthenticationRateLimited,
    AuthenticationUnavailable,
    IdentityConflict,
)
from app.modules.identity.passwords import (
    blocklist,
    encryption_key,
    new_password,
    open_seed,
    seal_seed,
    totp_step,
)
from app.modules.identity.repositories import browser_session, require_fresh, verify_session
from app.modules.identity.secrets import CEREMONY_LIMIT, now
from app.platform.database import transaction
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

# Do not expose a credential until both login and step-up can use it (#272).
PASSWORD_LOGIN_READY = False


@dataclass(frozen=True)
class PasswordStatus:
    """Private controls available in account security."""

    account_id: UUID
    available: bool
    email: str | None
    version: UUID | None


@dataclass(frozen=True)
class AuthenticatorSetup:
    """The seed is returned only when creating a fresh setup."""

    setup_id: UUID
    secret: str = field(repr=False)


async def available() -> bool:
    """A missing setup dependency must never disable passkey sign-in."""
    if not PASSWORD_LOGIN_READY:
        return False
    try:
        encryption_key()
        await blocklist()
    except AuthenticationUnavailable:
        return False
    return True


async def password_status(db: AsyncSession, token: str | None) -> PasswordStatus:
    """Do not return private credential data in the status projection."""
    enabled = await available()
    async with transaction(db):
        owner = await verify_session(db, token)
        email = await db.get(VerifiedEmail, owner.id)
        method = await db.get(PasswordMethod, owner.id)
        return PasswordStatus(
            owner.id, enabled, email.address if email else None, method.version if method else None
        )


async def usable_password(db: AsyncSession, account: UUID) -> bool:
    """Only a confirmed pair with a decryptable seed can replace the last passkey."""
    if not PASSWORD_LOGIN_READY or not await db.get(VerifiedEmail, account):
        return False
    method = await db.get(PasswordMethod, account)
    if method is None:
        return False
    try:
        open_seed(account, method.version, method.encrypted_seed)
    except AuthenticationUnavailable:
        return False
    return True


async def _owner(db: AsyncSession, token: str | None, expected: UUID) -> tuple[UUID, str]:
    owner, session = await browser_session(db, token)
    if owner.id != expected:
        raise IdentityConflict()
    require_fresh(Principal(owner.id, owner.name, session.verified_at))
    if not PASSWORD_LOGIN_READY:
        raise AuthenticationUnavailable()
    email = await db.get(VerifiedEmail, expected)
    if email is None:
        raise IdentityConflict()
    return session.management_id, email.address


async def begin_setup(
    db: AsyncSession, token: str | None, account: UUID, version: UUID | None
) -> AuthenticatorSetup:
    """Replace only the unconfirmed setup. Never overwrite an active method here."""
    async with transaction(db):
        session, _ = await _owner(db, token, account)
        if not await available():
            raise AuthenticationUnavailable()
        if (
            await db.scalar(
                select(PasswordMethod.version).where(PasswordMethod.account_id == account)
            )
            != version
        ):
            raise IdentityConflict()
        await db.execute(
            delete(PendingAuthenticator).where(PendingAuthenticator.account_id == account)
        )
        seed = token_bytes(20)
        identifier = uuid4()
        db.add(
            PendingAuthenticator(
                account_id=account,
                setup_id=identifier,
                session_id=session,
                encrypted_seed=seal_seed(account, identifier, seed),
                expires_at=now() + CEREMONY_LIMIT,
                attempts=0,
            )
        )
        return AuthenticatorSetup(identifier, b32encode(seed).decode())


async def _pending(
    db: AsyncSession, account: UUID, session: UUID, identifier: UUID
) -> PendingAuthenticator:
    pending = await db.get(PendingAuthenticator, account, with_for_update=True)
    if (
        pending is None
        or pending.setup_id != identifier
        or pending.session_id != session
        or pending.expires_at <= now()
    ):
        raise IdentityConflict()
    return pending


async def finish_setup(
    db: AsyncSession, token: str | None, account: UUID, identifier: UUID, password: str, code: str
) -> None:
    """Hash outside locks, then recheck the session, setup and proof under lock."""
    async with transaction(db):
        session, email = await _owner(db, token, account)
        await _pending(db, account, session, identifier)
    await limit_attempts(db, "password-setup", str(account), limit=10)
    stored = await new_password(password, email)
    async with transaction(db):
        session, _ = await _owner(db, token, account)
        pending = await _pending(db, account, session, identifier)
        seed = open_seed(account, identifier, pending.encrypted_seed)
        step = totp_step(seed, code, now())
        if step is not None:
            await db.merge(
                PasswordMethod(
                    account_id=account,
                    version=identifier,
                    password_hash=stored,
                    encrypted_seed=pending.encrypted_seed,
                    last_step=step,
                )
            )
            await db.delete(pending)
            return
        pending.attempts += 1
        exhausted = pending.attempts >= 5
        if exhausted:
            await db.delete(pending)
    if exhausted:
        raise AuthenticationRateLimited()
    raise AuthenticationFailed()


async def cancel_setup(
    db: AsyncSession, token: str | None, account: UUID, identifier: UUID
) -> None:
    """A stale cancellation cannot discard another browser's setup."""
    async with transaction(db):
        owner, session = await browser_session(db, token)
        if owner.id != account:
            raise IdentityConflict()
        await db.execute(
            delete(PendingAuthenticator).where(
                PendingAuthenticator.account_id == account,
                PendingAuthenticator.session_id == session.management_id,
                PendingAuthenticator.setup_id == identifier,
            )
        )


async def remove_password(
    db: AsyncSession, token: str | None, account: UUID, version: UUID
) -> None:
    """Serialize removal with passkey changes and pending replacements."""
    async with transaction(db):
        await _owner(db, token, account)
        method = await db.get(PasswordMethod, account)
        if (
            method is None
            or method.version != version
            or await db.scalar(
                select(Passkey.management_id).where(Passkey.account_id == account).limit(1)
            )
            is None
        ):
            raise IdentityConflict()
        await db.execute(
            delete(PendingAuthenticator).where(PendingAuthenticator.account_id == account)
        )
        await db.delete(method)
