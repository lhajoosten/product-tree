"""Grant-scoped registration and complete credential replacement."""

from uuid import UUID, uuid4

from app.modules.authn.config import BrowserIdentity
from app.modules.authn.contracts import (
    Invitation,
    RegistrationPurpose,
    WorkspaceOperations,
)
from app.modules.authn.entities import (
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
from app.modules.authn.grants import current_grant
from app.modules.authn.methods.webauthn import Options, creation_options, verified_passkey
from app.modules.authn.repositories import (
    AuthenticationWriter,
)
from app.modules.authn.secrets import CEREMONY_LIMIT, digest, now
from app.modules.identity.public import (
    AuthenticationFailed,
    active_account,
    enroll_account,
)
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession
from webauthn import (
    options_to_json,
)


async def registration_options(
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

    options = creation_options(config, account_id, name)
    ceremony_id = uuid4()
    AuthenticationWriter(db).stage(
        Ceremony(
            id=ceremony_id,
            kind="register",
            account_id=account_id,
            account_name=name,
            challenge=options.challenge,
            grant_digest=key,
            expires_at=min(now() + CEREMONY_LIMIT, grant.expires_at),
        )
    )
    return Options(ceremony_id, options_to_json(options))


async def finish_registration(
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
    if grant.kind == "recovery":
        await _replace_credentials(db, grant, ceremony.account_id)
    else:
        await _enroll_account(db, grant, ceremony.account_id, ceremony.account_name, workspaces)

    AuthenticationWriter(db).stage(passkey)
    await AuthenticationWriter(db).discard(grant)
    return ceremony.account_id if grant.kind == "recovery" else None


async def _enroll_account(
    db: AsyncSession, grant: Grant, account_id: UUID, name: str, workspaces: WorkspaceOperations
) -> None:
    await enroll_account(db, account_id, name)
    if grant.kind == "bootstrap":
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
