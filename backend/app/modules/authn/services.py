"""Coordinate authentication transactions, rate limits and single-use challenges."""

from uuid import UUID

from app.modules.authn.attempts import limit_attempts
from app.modules.authn.config import BrowserIdentity
from app.modules.authn.contracts import RegistrationPurpose, WorkspaceOperations, WorkspaceView
from app.modules.authn.methods.webauthn import (
    Options,
    assertion_options,
    consume_ceremony,
    finish_assertion,
)
from app.modules.authn.recovery_codes import IssuedCodes, stage_codes
from app.modules.authn.registration import finish_registration, registration_options
from app.modules.authn.repositories import (
    AuthenticationWriter,
    browser_session,
    remove_session,
    verify_session,
)
from app.modules.authn.secrets import FRESH_LIMIT, now
from app.modules.identity.public import AuthenticationFailed, AuthenticationRequired, Principal
from app.platform.database import transaction
from sqlalchemy.ext.asyncio import AsyncSession


async def read_session(
    db: AsyncSession, token: str | None, workspaces: WorkspaceOperations
) -> tuple[Principal, list[WorkspaceView], bool]:
    """Refresh the session and read visible workspaces in the same transaction."""
    async with transaction(db):
        account = await verify_session(db, token)
        visible = await workspaces.visible(db, account.id)
        return account, visible, now() < account.verified_at + FRESH_LIMIT


async def logout(db: AsyncSession, token: str | None) -> None:
    """An expired or missing cookie can be cleared without a valid session."""
    async with transaction(db):
        try:
            _, session = await browser_session(db, token)
        except AuthenticationRequired:
            return
        await AuthenticationWriter(db).discard(session)


async def start_registration(
    db: AsyncSession,
    config: BrowserIdentity,
    peer: str,
    token: str,
    name: str | None,
    purpose: RegistrationPurpose | None,
    workspaces: WorkspaceOperations,
) -> Options:
    """Check grant scope before creating a registration challenge."""
    await limit_attempts(db, "registration_options", peer, limit=20)
    async with transaction(db):
        return await registration_options(db, config, token, name, purpose, workspaces)


async def complete_registration(
    db: AsyncSession,
    config: BrowserIdentity,
    peer: str,
    identifier: UUID,
    credential: str,
    workspaces: WorkspaceOperations,
) -> None:
    """Consume the challenge independently of the atomic enrollment transaction."""
    await limit_attempts(db, "registration_verify", peer, limit=20)
    ceremony = await consume_ceremony(db, identifier, "register")
    async with transaction(db):
        await finish_registration(db, config, ceremony, credential, workspaces)


async def complete_recovery(
    db: AsyncSession,
    config: BrowserIdentity,
    peer: str,
    identifier: UUID,
    credential: str,
    workspaces: WorkspaceOperations,
) -> IssuedCodes:
    """Rotate backups in the same transaction as full replacement."""
    await limit_attempts(db, "registration_verify", peer, limit=20)
    ceremony = await consume_ceremony(db, identifier, "register")
    async with transaction(db):
        account = await finish_registration(db, config, ceremony, credential, workspaces)

        if account is None:
            raise AuthenticationFailed()
        return stage_codes(db, account)


async def start_sign_in(db: AsyncSession, config: BrowserIdentity, peer: str) -> Options:
    """Start an unbound assertion."""
    await limit_attempts(db, "sign_in_options", peer, limit=60)
    async with transaction(db):
        return await assertion_options(db, config)


async def complete_sign_in(
    db: AsyncSession,
    config: BrowserIdentity,
    peer: str,
    identifier: UUID,
    credential: str,
    previous: str | None,
    device: str,
) -> str:
    """Release the first account lock before revoking a possibly unrelated session."""
    await limit_attempts(db, "sign_in_verify", peer, limit=60)
    ceremony = await consume_ceremony(db, identifier, "sign_in")
    async with transaction(db):
        token = await finish_assertion(db, config, ceremony, credential, device=device)
    if previous is not None:
        async with transaction(db):
            await remove_session(db, previous)
    return token


async def start_reauthentication(
    db: AsyncSession, config: BrowserIdentity, peer: str, token: str | None
) -> Options:
    """Bind the challenge to the verified session."""
    await limit_attempts(db, "reauth_options", peer, limit=60)
    async with transaction(db):
        _, session = await browser_session(db, token)
        return await assertion_options(db, config, session)


async def complete_reauthentication(
    db: AsyncSession,
    config: BrowserIdentity,
    peer: str,
    identifier: UUID,
    credential: str,
    token: str | None,
) -> str:
    """Verify and rotate the same session."""
    await limit_attempts(db, "reauth_verify", peer, limit=60)
    ceremony = await consume_ceremony(db, identifier, "reauthenticate")
    async with transaction(db):
        _, session = await browser_session(db, token)
        return await finish_assertion(db, config, ceremony, credential, session)
