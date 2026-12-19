"""A password proof grants only an attempt at the second factor."""

from dataclasses import dataclass, field
from typing import Literal
from uuid import UUID, uuid4

from app.modules.authn.attempts import limit_attempts
from app.modules.authn.contracts import SessionClient
from app.modules.authn.entities import PasswordChallenge, PasswordMethod, Session
from app.modules.authn.exceptions import (
    AuthenticationFailed,
    AuthenticationRequired,
    AuthenticationUnavailable,
)
from app.modules.authn.methods.passwords import (
    encryption_key,
    hash_password,
    matches_password,
    open_seed,
    totp_step,
)
from app.modules.authn.repositories import (
    browser_session,
    create_session,
    remove_session,
    rotate_session,
)
from app.modules.authn.secrets import CEREMONY_LIMIT, digest, issue_secret, now
from app.modules.identity.public import account_for_email, lock_account, verified_address
from app.platform.database import transaction
from app.platform.observability.recorder import record_authenticated_user
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

type Purpose = Literal["sign_in", "reauthenticate"]


@dataclass(frozen=True)
class PasswordCredentials:
    """First-factor credentials bound to the requested authentication purpose."""

    purpose: Purpose
    email: str
    password: str = field(repr=False)


@dataclass(frozen=True)
class PasswordVerification:
    """Second-factor proof bound to the browser challenge."""

    identifier: UUID
    purpose: Purpose
    browser: str = field(repr=False)
    code: str = field(repr=False)


def login_enabled() -> bool:
    """Keep existing methods usable while the enrollment blocklist is offline."""
    try:
        encryption_key()
    except AuthenticationUnavailable:
        return False
    return True


async def _lookup(db: AsyncSession, email: str, password: str) -> tuple[UUID, UUID]:
    async with transaction(db):
        candidate = account_for_email(email).scalar_subquery()
        row = (
            await db.execute(
                select(
                    PasswordMethod.account_id, PasswordMethod.version, PasswordMethod.password_hash
                ).where(PasswordMethod.account_id == candidate)
            )
        ).one_or_none()
    if row is None:
        await hash_password(password)
        raise AuthenticationFailed()
    if not await matches_password(password, row.password_hash):
        raise AuthenticationFailed()
    return row.account_id, row.version


async def _active(db: AsyncSession, account: UUID, version: UUID) -> PasswordMethod:
    owner = await lock_account(db, account)
    method = await db.get(PasswordMethod, account)
    if owner is None or owner.disabled_at or method is None or method.version != version:
        raise AuthenticationFailed()
    return method


async def _same_session(db: AsyncSession, token: str | None, account: UUID) -> Session:
    try:
        owner, session = await browser_session(db, token)
    except AuthenticationRequired as exc:
        raise AuthenticationFailed() from exc
    if owner.id != account:
        raise AuthenticationFailed()
    return session


async def start_login(
    db: AsyncSession, peer: str, token: str | None, credentials: PasswordCredentials
) -> tuple[UUID, str]:
    """Never set a session on completion of the password step."""
    encryption_key()
    await limit_attempts(db, "password-peer", peer, limit=30)
    await limit_attempts(db, "password-address", credentials.email.casefold(), limit=10)
    account, version = await _lookup(db, credentials.email, credentials.password)
    browser, key = issue_secret()
    identifier = uuid4()
    async with transaction(db):
        await _active(db, account, version)
        current = await verified_address(db, account)
        if current is None or current != credentials.email:
            raise AuthenticationFailed()
        if credentials.purpose == "reauthenticate":
            await _same_session(db, token, account)
        db.add(
            PasswordChallenge(
                id=identifier,
                account_id=account,
                version=version,
                browser_digest=key,
                session_digest=digest(token) if token else None,
                purpose=credentials.purpose,
                attempts=0,
                expires_at=now() + CEREMONY_LIMIT,
            )
        )
    return identifier, browser


async def cancel_login(db: AsyncSession, identifier: UUID, browser: str) -> None:
    """Discard only the challenge belonging to this browser."""
    async with transaction(db):
        await db.execute(
            delete(PasswordChallenge).where(
                PasswordChallenge.id == identifier,
                PasswordChallenge.browser_digest == digest(browser),
            )
        )


async def _challenge(
    db: AsyncSession, identifier: UUID, browser: str, token: str | None, purpose: Purpose
) -> tuple[PasswordChallenge, PasswordMethod]:
    account = await db.scalar(
        select(PasswordChallenge.account_id).where(PasswordChallenge.id == identifier)
    )
    if account is None:
        raise AuthenticationFailed()
    # Lock the account first, as in suspension and credential changes.
    await lock_account(db, account)
    proof = await db.get(PasswordChallenge, identifier, with_for_update=True)
    if (
        proof is None
        or proof.expires_at <= now()
        or proof.browser_digest != digest(browser)
        or proof.session_digest != (digest(token) if token else None)
        or proof.purpose != purpose
    ):
        raise AuthenticationFailed()
    return proof, await _active(db, account, proof.version)


async def _complete(
    db: AsyncSession,
    proof: PasswordChallenge,
    method: PasswordMethod,
    code: str,
    client: SessionClient,
) -> str | None:
    seed = open_seed(method.account_id, method.version, method.encrypted_seed)
    step = totp_step(seed, code, now(), last_step=method.last_step)
    if step is None:
        proof.attempts += 1
        if proof.attempts >= 5:
            await db.delete(proof)
        return None
    method.last_step = step
    await db.delete(proof)
    record_authenticated_user(method.account_id, "password_totp")
    if proof.purpose == "reauthenticate":
        session = await _same_session(db, client.token, method.account_id)
        return rotate_session(session)
    return create_session(db, method.account_id, client.device)


async def finish_login(
    db: AsyncSession,
    peer: str,
    verification: PasswordVerification,
    client: SessionClient,
) -> str:
    """Consume the step atomically with issuing or rotating the session."""
    await limit_attempts(db, "totp-peer", peer, limit=40)
    async with transaction(db):
        proof, method = await _challenge(
            db, verification.identifier, verification.browser, client.token, verification.purpose
        )
        result = await _complete(db, proof, method, verification.code, client)
    if result is None:
        raise AuthenticationFailed()
    if verification.purpose == "sign_in" and client.token:
        async with transaction(db):
            await remove_session(db, client.token)
    return result
