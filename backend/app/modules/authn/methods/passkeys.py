"""Session-bound management of the current account's sign-in credentials."""

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID, uuid4

from app.modules.authn.attempts import limit_attempts
from app.modules.authn.config import BrowserIdentity
from app.modules.authn.contracts import CeremonyProof
from app.modules.authn.entities import Ceremony, Passkey, Session
from app.modules.authn.exceptions import AuthenticationFailed, LastPasskeyRequired
from app.modules.authn.methods.password_setup import usable_password
from app.modules.authn.methods.webauthn import (
    Options,
    consume_ceremony,
    creation_options,
    verified_passkey,
)
from app.modules.authn.repositories import (
    AuthenticationReader,
    browser_session,
    require_fresh,
    verify_session,
)
from app.modules.authn.secrets import CEREMONY_LIMIT, now
from app.modules.identity.public import AccountInfo, IdentityConflict, Principal
from app.platform.database import transaction
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from webauthn import options_to_json


@dataclass(frozen=True)
class PasskeySummary:
    """An opaque management handle never doubles as a WebAuthn credential identifier."""

    id: UUID
    label: str
    created_at: datetime | None
    last_used_at: datetime | None


@dataclass(frozen=True)
class PasskeyList:
    """Scope the response to the session that loaded the account page."""

    account_id: UUID
    passkeys: list[PasskeySummary]


async def list_passkeys(db: AsyncSession, token: str | None) -> PasskeyList:
    """Read only display metadata for the active account."""
    async with transaction(db):
        owner = await verify_session(db, token)
        rows = await db.execute(
            select(Passkey.management_id, Passkey.label, Passkey.created_at, Passkey.last_used_at)
            .where(Passkey.account_id == owner.id)
            .order_by(Passkey.created_at.nulls_first(), Passkey.management_id)
        )
        return PasskeyList(owner.id, [PasskeySummary(*row) for row in rows])


async def _owner(
    db: AsyncSession, token: str | None, expected: UUID
) -> tuple[AccountInfo, Session]:
    # Hold the account lock through every credential mutation.
    account, session = await browser_session(db, token)
    if account.id != expected:
        raise IdentityConflict()
    require_fresh(Principal(account.id, account.name, session.verified_at))
    return account, session


async def start_passkey(
    db: AsyncSession, config: BrowserIdentity, token: str | None, expected: UUID, peer: str
) -> Options:
    """Exclude the owner's existing credentials and bind creation to this exact session."""
    await limit_attempts(db, "passkey_options", peer, limit=20)
    async with transaction(db):
        owner, session = await _owner(db, token, expected)
        existing = await AuthenticationReader(db).credential_ids(owner.id)
        options = creation_options(config, owner.id, owner.name, exclude=existing)
        identifier = uuid4()
        db.add(
            Ceremony(
                id=identifier,
                kind="add_passkey",
                account_id=owner.id,
                session_digest=session.digest,
                challenge=options.challenge,
                expires_at=now() + CEREMONY_LIMIT,
            )
        )
        return Options(identifier, options_to_json(options))


@dataclass(frozen=True)
class PasskeyEnrollment:
    """The account and ceremony selected for the new labeled credential."""

    expected: UUID
    proof: CeremonyProof
    label: str


async def complete_passkey(
    db: AsyncSession,
    config: BrowserIdentity,
    token: str | None,
    enrollment: PasskeyEnrollment,
) -> None:
    """Consume once and recheck freshness after the platform prompt."""
    ceremony = await consume_ceremony(db, enrollment.proof.identifier, "add_passkey")
    async with transaction(db):
        owner, session = await _owner(db, token, enrollment.expected)
        if ceremony.account_id != owner.id or ceremony.session_digest != session.digest:
            raise AuthenticationFailed()
        key = await verified_passkey(db, config, ceremony, enrollment.proof.credential)
        key.label = enrollment.label
        db.add(key)


async def _owned_key(
    db: AsyncSession, token: str | None, expected: UUID, identifier: UUID
) -> Passkey:
    await _owner(db, token, expected)
    key = await db.scalar(
        select(Passkey).where(Passkey.account_id == expected, Passkey.management_id == identifier)
    )
    if key is None:
        raise IdentityConflict()
    return key


async def rename_passkey(
    db: AsyncSession, token: str | None, expected: UUID, identifier: UUID, label: str
) -> None:
    """Change only the private label, leaving authenticator material untouched."""
    async with transaction(db):
        key = await _owned_key(db, token, expected, identifier)
        key.label = label


async def revoke_passkey(
    db: AsyncSession, token: str | None, expected: UUID, identifier: UUID
) -> None:
    """Serialize the last-method check with removal, enrollment and recovery."""
    async with transaction(db):
        key = await _owned_key(db, token, expected, identifier)
        other = await db.scalar(
            select(Passkey.management_id)
            .where(Passkey.account_id == expected, Passkey.management_id != identifier)
            .limit(1)
        )
        if other is None and not await usable_password(db, expected):
            raise LastPasskeyRequired()
        await db.delete(key)
