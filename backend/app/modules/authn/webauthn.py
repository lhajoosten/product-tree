"""WebAuthn ceremony verification and atomic credential replacement."""

from binascii import Error as Base64Error
from dataclasses import dataclass
from uuid import UUID, uuid4

from app.modules.authn.config import BrowserIdentity
from app.modules.authn.contracts import (
    CeremonyKind,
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
    Session,
)
from app.modules.authn.grants import current_grant
from app.modules.authn.repositories import (
    AuthenticationReader,
    AuthenticationWriter,
    create_session,
    rotate_session,
)
from app.modules.authn.secrets import CEREMONY_LIMIT, digest, now
from app.modules.identity.public import (
    AuthenticationFailed,
    AuthenticationRequired,
    IdentityConflict,
    active_account,
    enroll_account,
)
from app.platform.database import transaction
from app.platform.observability.recorder import record_authenticated_user
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession
from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import (
    parse_authentication_credential_json,
    parse_client_data_json,
    parse_registration_credential_json,
)
from webauthn.helpers.exceptions import WebAuthnException
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialCreationOptions,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

_UNTRUSTED_CREDENTIAL_ERRORS = (WebAuthnException, Base64Error, ValueError, TypeError, KeyError)


@dataclass(frozen=True)
class Options:
    """The browser options and server-side reference for a pending ceremony."""

    ceremony_id: UUID
    public_key_json: str


def creation_options(
    config: BrowserIdentity, account_id: UUID, name: str, *, exclude: list[bytes] | None = None
) -> PublicKeyCredentialCreationOptions:
    """Require a discoverable credential and user verification for every registration."""
    return generate_registration_options(
        exclude_credentials=[PublicKeyCredentialDescriptor(id=key) for key in exclude or []],
        rp_id=config.rp_id,
        rp_name="Product Tree",
        user_id=account_id.bytes,
        user_name=name,
        user_display_name=name,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED,
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
        timeout=int(CEREMONY_LIMIT.total_seconds() * 1000),
    )


async def verified_passkey(
    db: AsyncSession, config: BrowserIdentity, ceremony: Ceremony, credential_json: str
) -> Passkey:
    """Verify an attestation against a consumed challenge before persisting a credential."""
    if ceremony.account_id is None:
        raise AuthenticationFailed()
    try:
        credential = parse_registration_credential_json(credential_json)
        _check_top_level(credential.response.client_data_json)
        verified = verify_registration_response(
            credential=credential,
            expected_challenge=ceremony.challenge,
            expected_rp_id=config.rp_id,
            expected_origin=config.origin,
            require_user_verification=True,
        )
    except _UNTRUSTED_CREDENTIAL_ERRORS as exc:
        raise AuthenticationFailed() from exc

    if await AuthenticationReader(db).credential(verified.credential_id) is not None:
        raise IdentityConflict()
    return Passkey(
        id=verified.credential_id,
        account_id=ceremony.account_id,
        public_key=verified.credential_public_key,
        sign_count=verified.sign_count,
        created_at=now(),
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


async def assertion_options(
    db: AsyncSession, config: BrowserIdentity, session: Session | None = None
) -> Options:
    """Create a sign-in or session-bound reauthentication challenge."""
    allowed: list[PublicKeyCredentialDescriptor] | None = None
    if session is not None:
        passkey_ids = await AuthenticationReader(db).credential_ids(session.account_id)
        allowed = [PublicKeyCredentialDescriptor(id=key) for key in passkey_ids]
    options = generate_authentication_options(
        rp_id=config.rp_id,
        allow_credentials=allowed,
        user_verification=UserVerificationRequirement.REQUIRED,
        timeout=int(CEREMONY_LIMIT.total_seconds() * 1000),
    )
    ceremony_id = uuid4()
    AuthenticationWriter(db).stage(
        Ceremony(
            id=ceremony_id,
            kind="sign_in" if session is None else "reauthenticate",
            challenge=options.challenge,
            expires_at=now() + CEREMONY_LIMIT,
            account_id=session.account_id if session else None,
            session_digest=session.digest if session else None,
        )
    )
    return Options(ceremony_id, options_to_json(options))


async def consume_ceremony(db: AsyncSession, identifier: UUID, kind: CeremonyKind) -> Ceremony:
    """Consume before parsing untrusted credentials, including on rejected verification."""
    async with transaction(db):
        ceremony = await AuthenticationWriter(db).take_ceremony(identifier, kind)
    if ceremony is None or now() >= ceremony.expires_at:
        raise AuthenticationFailed()
    return ceremony


def _check_top_level(data: bytes) -> None:
    if parse_client_data_json(data).cross_origin:
        raise AuthenticationFailed()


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


async def finish_assertion(
    db: AsyncSession,
    config: BrowserIdentity,
    ceremony: Ceremony,
    credential_json: str,
    session: Session | None = None,
    *,
    device: str = "Browser",
) -> str:
    """Verify against the stored credential and rotate the session on reauthentication."""
    try:
        credential = parse_authentication_credential_json(credential_json)
        _check_top_level(credential.response.client_data_json)
    except _UNTRUSTED_CREDENTIAL_ERRORS as exc:
        raise AuthenticationFailed() from exc
    account_id = await AuthenticationReader(db).credential_owner(credential.raw_id)
    _check_assertion_scope(account_id, credential.response.user_handle, ceremony, session)

    try:
        await active_account(db, account_id)
    except AuthenticationRequired as exc:
        raise AuthenticationFailed() from exc
    passkey = await AuthenticationReader(db).credential(credential.raw_id)
    if passkey is None or passkey.account_id != account_id:
        raise AuthenticationFailed()
    try:
        verified = verify_authentication_response(
            credential=credential,
            expected_challenge=ceremony.challenge,
            expected_rp_id=config.rp_id,
            expected_origin=config.origin,
            credential_public_key=passkey.public_key,
            credential_current_sign_count=passkey.sign_count,
            require_user_verification=True,
        )
    except _UNTRUSTED_CREDENTIAL_ERRORS as exc:
        raise AuthenticationFailed() from exc

    record_authenticated_user(account_id, "passkey")
    passkey.sign_count = verified.new_sign_count
    passkey.last_used_at = now()
    if session is not None:
        # Keep the original absolute lifetime when renewing proof of presence.
        token = rotate_session(session)
    else:
        token = create_session(db, account_id, device)
    return token


def _check_assertion_scope(
    account_id: UUID,
    user_handle: bytes | None,
    ceremony: Ceremony,
    session: Session | None,
) -> None:
    if session is not None and (
        session.account_id != account_id or ceremony.session_digest != session.digest
    ):
        raise AuthenticationFailed()
    if user_handle != account_id.bytes and (session is None or user_handle is not None):
        raise AuthenticationFailed()
