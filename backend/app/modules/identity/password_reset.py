"""A reset link never authenticates a user or replaces the second factor."""

from uuid import UUID, uuid4

from app.modules.identity import mail
from app.modules.identity.attempts import limit_attempts
from app.modules.identity.enrollment import available
from app.modules.identity.entities import (
    Account,
    Grant,
    PasswordChallenge,
    PasswordMethod,
    PasswordReset,
    PendingAuthenticator,
    RecoveryLink,
    RecoveryNotice,
    VerifiedEmail,
)
from app.modules.identity.exceptions import AuthenticationFailed, EmailDeliveryFailed
from app.modules.identity.passwords import new_password, open_seed, seal_seed, totp_step
from app.modules.identity.repositories import IdentityWriter
from app.modules.identity.secrets import RECOVERY_LIMIT, digest, issue_secret, now
from app.platform.database import transaction
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker


async def _issue(db: AsyncSession, email: str) -> str | None:
    if not await available():
        return None
    async with transaction(db):
        account = await db.scalar(
            select(VerifiedEmail.account_id).where(VerifiedEmail.address == email)
        )
        if account is None:
            return None
        owner = await db.get(Account, account, with_for_update=True)
        current = await db.get(VerifiedEmail, account)
        method = await db.get(PasswordMethod, account)
        if (
            owner is None
            or owner.disabled_at
            or not current
            or current.address != email
            or not method
        ):
            return None
        token, key = issue_secret()
        db.add(
            PasswordReset(
                digest=key,
                account_id=account,
                version=method.version,
                expires_at=now() + RECOVERY_LIMIT,
                attempts=0,
            )
        )
        return token


async def deliver_reset(
    sessions: async_sessionmaker[AsyncSession], email: str, origin: str
) -> None:
    """Perform account lookup and delivery after the neutral response has been sent."""
    async with sessions() as db:
        token = await _issue(db, email)
        if not token:
            return
        try:
            await mail.send_reset_link(email, origin + "/reset-password#" + token)
        except EmailDeliveryFailed:
            # Drop undelivered proofs. Retrying a request creates a fresh link.
            async with transaction(db):
                await db.execute(delete(PasswordReset).where(PasswordReset.digest == digest(token)))


async def _current(db: AsyncSession, key: bytes) -> tuple[PasswordReset, PasswordMethod, str]:
    account = await db.scalar(select(PasswordReset.account_id).where(PasswordReset.digest == key))
    if account is None:
        raise AuthenticationFailed()
    # The session retains objects across commits. Reload under the lock after hashing.
    owner = await db.get(Account, account, with_for_update=True, populate_existing=True)
    link = await db.get(PasswordReset, key, with_for_update=True, populate_existing=True)
    email = await db.get(VerifiedEmail, account, populate_existing=True)
    method = await db.get(PasswordMethod, account, populate_existing=True)
    if (
        owner is None
        or owner.disabled_at
        or link is None
        or link.expires_at <= now()
        or method is None
        or method.version != link.version
        or email is None
    ):
        raise AuthenticationFailed()
    return link, method, email.address


async def _invalidate(db: AsyncSession, account: UUID, email: str) -> None:
    await IdentityWriter(db).revoke_sessions(account)
    await db.execute(delete(PasswordReset).where(PasswordReset.account_id == account))
    await db.execute(delete(RecoveryLink).where(RecoveryLink.account_id == account))
    await db.execute(delete(PasswordChallenge).where(PasswordChallenge.account_id == account))
    await db.execute(delete(PendingAuthenticator).where(PendingAuthenticator.account_id == account))
    await db.execute(delete(Grant).where(Grant.account_id == account, Grant.kind == "recovery"))
    db.add(
        RecoveryNotice(account_id=account, recipient=email, password_changed=True, created_at=now())
    )


async def reset_password(db: AsyncSession, peer: str, token: str, password: str, code: str) -> None:
    """Check twice around the expensive hash. Keep the authenticator and its replay counter."""
    await limit_attempts(db, "reset-confirm", peer, limit=20)
    key = digest(token)
    async with transaction(db):
        _, _, email = await _current(db, key)
    stored = await new_password(password, email)
    async with transaction(db):
        link, method, email = await _current(db, key)
        seed = open_seed(method.account_id, method.version, method.encrypted_seed)
        step = totp_step(seed, code, now(), last_step=method.last_step)
        if step is not None:
            method.password_hash = stored
            method.last_step = step
            method.version = uuid4()
            method.encrypted_seed = seal_seed(method.account_id, method.version, seed)
            await _invalidate(db, method.account_id, email)
            return
        link.attempts += 1
        if link.attempts >= 5:
            await db.delete(link)
    raise AuthenticationFailed()
