"""Private email ownership proofs, independent of enrollment and operator recovery."""

import hmac
from dataclasses import dataclass
from datetime import timedelta
from secrets import compare_digest, randbelow, token_bytes
from uuid import UUID

from app.modules.identity.attempts import limit_attempts
from app.modules.identity.entities import (
    Grant,
    PasswordChallenge,
    PasswordReset,
    PendingAuthenticator,
    PendingEmail,
    RecoveryLink,
    RecoveryNotice,
    VerifiedEmail,
)
from app.modules.identity.exceptions import (
    AuthenticationFailed,
    AuthenticationRateLimited,
    EmailDeliveryFailed,
    EmailUnavailable,
    IdentityConflict,
)
from app.modules.identity.mail import send_verification
from app.modules.identity.repositories import require_fresh, verify_session
from app.modules.identity.secrets import now
from app.platform.config import settings
from app.platform.database import transaction
from sqlalchemy import delete
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

_LOCAL_KEY = token_bytes(32)
_MAX_FAILURES = 5


@dataclass(frozen=True)
class EmailStatus:
    """Only the currently signed-in account can read this projection."""

    account_id: UUID
    verified: str | None
    pending: str | None


async def email_status(db: AsyncSession, token: str | None) -> EmailStatus:
    """Omit expired claims even before scheduled cleanup."""
    async with transaction(db):
        principal = await verify_session(db, token)
        verified = await db.get(VerifiedEmail, principal.id)
        pending = await db.get(PendingEmail, principal.id)
        return EmailStatus(
            principal.id,
            verified.address if verified else None,
            pending.address if pending and pending.expires_at > now() else None,
        )


def _key() -> bytes:
    if settings.email_verification_key is not None:
        return settings.email_verification_key.get_secret_value().encode()
    if settings.environment in ("development", "test"):
        return _LOCAL_KEY
    raise EmailDeliveryFailed()


def _proof(account_id: UUID, address: str, code: str) -> bytes:
    message = f"profile-email:{account_id}:{address}:{code}".encode()
    return hmac.digest(_key(), message, "sha256")


def _new_code(account_id: UUID, pending: PendingEmail | None) -> str:
    _key()  # Check deployment configuration before sending any mail.
    while True:
        code = f"{randbelow(100_000_000):08d}"
        # A resend must invalidate the preceding digits even on a repeated draw.
        if pending is None or not compare_digest(
            pending.proof_digest, _proof(account_id, pending.address, code)
        ):
            return code


async def issue_proof(db: AsyncSession, account_id: UUID, address: str, code: str) -> None:
    """Replace the previous proof under the caller's account lock."""
    current = await db.get(VerifiedEmail, account_id)
    if current and current.address == address:
        raise EmailUnavailable()
    await db.merge(
        PendingEmail(
            account_id=account_id,
            address=address,
            proof_digest=_proof(account_id, address, code),
            expires_at=now() + timedelta(minutes=10),
            failed_attempts=0,
        )
    )


async def redeem_proof(
    db: AsyncSession, account_id: UUID, code: str
) -> AuthenticationFailed | AuthenticationRateLimited | None:
    """Assign the mailbox, revoke stale recovery and queue a change notice.

    The caller holds the account lock. A competing claim on another account
    rolls back this entire transaction, including removal of the old address.
    """
    pending = await db.get(PendingEmail, account_id, with_for_update=True)
    if pending is None or pending.expires_at <= now():
        return AuthenticationFailed()
    if pending.failed_attempts >= _MAX_FAILURES:
        return AuthenticationRateLimited()
    if not compare_digest(pending.proof_digest, _proof(account_id, pending.address, code)):
        pending.failed_attempts += 1
        return (
            AuthenticationRateLimited()
            if pending.failed_attempts >= _MAX_FAILURES
            else AuthenticationFailed()
        )
    await db.execute(delete(PasswordReset).where(PasswordReset.account_id == account_id))
    await db.execute(delete(RecoveryLink).where(RecoveryLink.account_id == account_id))
    await db.execute(delete(PasswordChallenge).where(PasswordChallenge.account_id == account_id))
    await db.execute(
        delete(PendingAuthenticator).where(PendingAuthenticator.account_id == account_id)
    )
    previous = await db.scalar(
        delete(VerifiedEmail)
        .where(VerifiedEmail.account_id == account_id)
        .returning(VerifiedEmail.address)
    )
    assigned = await db.scalar(
        insert(VerifiedEmail)
        .values(account_id=account_id, address=pending.address, verified_at=now())
        .on_conflict_do_nothing(index_elements=[VerifiedEmail.address])
        .returning(VerifiedEmail.account_id)
    )
    if assigned is None:
        raise EmailUnavailable()
    await db.execute(delete(Grant).where(Grant.account_id == account_id, Grant.kind == "recovery"))
    if previous:
        db.add(
            RecoveryNotice(
                account_id=account_id, recipient=previous, created_at=now(), email_changed=True
            )
        )
    await db.delete(pending)
    return None


async def _check_owner(db: AsyncSession, token: str | None, expected: UUID) -> None:
    principal = await verify_session(db, token)
    if principal.id != expected:
        raise IdentityConflict()
    require_fresh(principal)


async def confirm_email(db: AsyncSession, token: str | None, expected: UUID, code: str) -> None:
    """Verify ownership while holding the same account lock as operator recovery."""
    async with transaction(db):
        await _check_owner(db, token, expected)
        failure = await redeem_proof(db, expected, code)
    # Raising inside the transaction would roll back the failed guess.
    if failure is not None:
        raise failure


async def request_email(db: AsyncSession, token: str | None, expected: UUID, address: str) -> None:
    """Send outside database locks, then recheck the session before replacing a proof."""
    async with transaction(db):
        await _check_owner(db, token, expected)
        current = await db.get(VerifiedEmail, expected)
        if current and current.address == address:
            raise EmailUnavailable()
        pending = await db.get(PendingEmail, expected)
        code = _new_code(expected, pending)
    await limit_attempts(db, "email-account", str(expected), limit=3)
    await limit_attempts(db, "email-recipient", address.casefold(), limit=5)
    await send_verification(address, code)
    async with transaction(db):
        await _check_owner(db, token, expected)
        await issue_proof(db, expected, address, code)
