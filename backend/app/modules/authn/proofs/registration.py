"""Grant-scoped registration and complete credential replacement."""

from uuid import UUID, uuid4

from app.modules.authn.attempts import limit_attempts
from app.modules.authn.config import BrowserIdentity
from app.modules.authn.contracts import (
    Invitation,
    RegistrationPurpose,
    WorkspaceOperations,
)
from app.modules.authn.entities import (
    BootstrapState,
    Ceremony,
    Grant,
    Passkey,
    PasswordChallenge,
    PasswordMethod,
    PasswordReset,
    PendingAuthenticator,
    PendingEmail,
    RecoveryCode,
    RecoveryLink,
    RecoveryNotice,
)
from app.modules.authn.exceptions import AuthenticationFailed
from app.modules.authn.methods.webauthn import (
    Options,
    consume_ceremony,
    creation_options,
    verified_passkey,
)
from app.modules.authn.proofs.grants import current_grant
from app.modules.authn.proofs.recovery_codes import IssuedCodes, stage_codes
from app.modules.authn.repositories import (
    AuthenticationWriter,
    active_account,
)
from app.modules.authn.secrets import CEREMONY_LIMIT, digest, now
from app.modules.identity.public import enroll_account
from app.platform.database import transaction
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession
from webauthn import (
    options_to_json,
)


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
        return await _registration_options(db, config, token, name, purpose, workspaces)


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
        await _finish_registration(db, config, ceremony, credential, workspaces)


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
        account = await _finish_registration(db, config, ceremony, credential, workspaces)

        if account is None:
            raise AuthenticationFailed()
        return stage_codes(db, account)


async def _registration_options(
    db: AsyncSession,
    config: BrowserIdentity,
    token: str,
    name: str | None,
    purpose: RegistrationPurpose | None,
    workspaces: WorkspaceOperations,
) -> Options:
    """Create registration options only for a valid scoped grant."""
    key = digest(token)
    grant = await current_grant(db, key, workspaces, start_ceremony=True)
    if grant.requires_email or grant.first_run:
        raise AuthenticationFailed()
    # Older clients omit purpose. An explicit choice must match the grant before any prompt.
    expected: RegistrationPurpose = "recovery" if grant.kind == "recovery" else "enrollment"
    if purpose is not None and purpose != expected:
        raise AuthenticationFailed()
    if grant.kind == "recovery" and grant.account_id is not None:
        account = await active_account(db, grant.account_id)
        account_id, name = account.id, account.name
    else:
        account_id = uuid4()
    if name is None:
        raise AuthenticationFailed()

    return stage_registration(db, config, grant, account_id, name)


def stage_registration(
    db: AsyncSession, config: BrowserIdentity, grant: Grant, account_id: UUID, name: str
) -> Options:
    """Bind the challenge to a checked grant and prospective identity."""
    options = creation_options(config, account_id, name)
    ceremony_id = uuid4()
    AuthenticationWriter(db).stage(
        Ceremony(
            id=ceremony_id,
            kind="register",
            account_id=account_id,
            account_name=name,
            challenge=options.challenge,
            grant_digest=grant.digest,
            expires_at=min(now() + CEREMONY_LIMIT, grant.expires_at),
        )
    )
    return Options(ceremony_id, options_to_json(options))


async def _finish_registration(
    db: AsyncSession,
    config: BrowserIdentity,
    ceremony: Ceremony,
    credential_json: str,
    workspaces: WorkspaceOperations,
) -> UUID | None:
    """Bind the verified passkey and consume the grant in a single transaction."""
    if (
        ceremony.grant_digest is None
        or ceremony.account_id is None
        or ceremony.account_name is None
    ):
        raise AuthenticationFailed()
    passkey = await verified_passkey(db, config, ceremony, credential_json)
    grant = await current_grant(db, ceremony.grant_digest, workspaces)
    if grant.requires_email or grant.first_run:
        raise AuthenticationFailed()
    if grant.kind == "recovery":
        await _replace_credentials(db, grant, ceremony.account_id)
    else:
        await enroll_for_grant(db, grant, ceremony.account_id, ceremony.account_name, workspaces)

    AuthenticationWriter(db).stage(passkey)
    await AuthenticationWriter(db).discard(grant)
    return ceremony.account_id if grant.kind == "recovery" else None


async def enroll_for_grant(
    db: AsyncSession,
    grant: Grant,
    account_id: UUID,
    name: str,
    workspaces: WorkspaceOperations,
    workspace_name: str | None = None,
) -> None:
    """Apply the grant within the same credential transaction."""
    await enroll_account(db, account_id, name)
    if grant.kind == "bootstrap":
        db.add(BootstrapState(singleton=True))
        if grant.first_run:
            if not workspace_name:
                raise AuthenticationFailed()
            await workspaces.create_first(db, account_id, workspace_name)
            return
        invitation = None
    elif grant.kind == "invite" and grant.workspace_id is not None and grant.role is not None:
        invitation = Invitation(grant.workspace_id, grant.role)
    else:
        raise AuthenticationFailed()
    await workspaces.enroll(db, account_id, invitation)


async def _replace_credentials(db: AsyncSession, grant: Grant, account_id: UUID) -> None:
    if grant.account_id != account_id or grant.notification_address is None:
        raise AuthenticationFailed()
    await db.execute(delete(PasswordReset).where(PasswordReset.account_id == account_id))
    await db.execute(delete(PasswordChallenge).where(PasswordChallenge.account_id == account_id))
    await db.execute(delete(RecoveryLink).where(RecoveryLink.account_id == account_id))
    await db.execute(delete(RecoveryCode).where(RecoveryCode.account_id == account_id))
    await db.execute(delete(PasswordMethod).where(PasswordMethod.account_id == account_id))
    await db.execute(delete(Passkey).where(Passkey.account_id == account_id))
    await db.execute(
        delete(PendingAuthenticator).where(PendingAuthenticator.account_id == account_id)
    )
    await db.execute(delete(PendingEmail).where(PendingEmail.account_id == account_id))
    await AuthenticationWriter(db).revoke_sessions(account_id)
    db.add(
        RecoveryNotice(
            account_id=account_id, recipient=grant.notification_address, created_at=now()
        )
    )
