"""WebAuthn ceremony verification and atomic credential replacement."""

from binascii import Error as Base64Error
from dataclasses import dataclass
from uuid import UUID, uuid4

from app.modules.identity.config import BrowserIdentity
from app.modules.identity.contracts import (
    CeremonyKind,
    GrantKind,
    Invitation,
    RegistrationPurpose,
    WorkspaceOperations,
)
from app.modules.identity.entities import (
    Account,
    Ceremony,
    Grant,
    Passkey,
    RecoveryNotice,
    Session,
)
from app.modules.identity.exceptions import (
    AuthenticationFailed,
    AuthenticationRequired,
    IdentityConflict,
)
from app.modules.identity.grants import current_grant
from app.modules.identity.repositories import active_account, create_session
from app.modules.identity.secrets import CEREMONY_LIMIT, digest, issue_secret, now
from app.platform.database import transaction
from app.platform.observability.recorder import record_authenticated_user
from sqlalchemy import delete, select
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
    expected = (
        RegistrationPurpose.RECOVERY
        if grant.kind == GrantKind.RECOVERY
        else RegistrationPurpose.ENROLLMENT
    )
    if purpose is not None and purpose != expected:
        raise AuthenticationFailed()
    if grant.kind == GrantKind.RECOVERY and grant.account_id is not None:
        account = await active_account(db, grant.account_id)
        account_id, name = account.id, account.name
    else:
        account_id = uuid4()
    if name is None:
        raise AuthenticationFailed()

    options = generate_registration_options(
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
    ceremony_id = uuid4()
    db.add(
        Ceremony(
            id=ceremony_id,
            kind=CeremonyKind.REGISTER,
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
        passkey_ids = await db.scalars(
            select(Passkey.id).where(Passkey.account_id == session.account_id)
        )
        allowed = [PublicKeyCredentialDescriptor(id=key) for key in passkey_ids]
    options = generate_authentication_options(
        rp_id=config.rp_id,
        allow_credentials=allowed,
        user_verification=UserVerificationRequirement.REQUIRED,
        timeout=int(CEREMONY_LIMIT.total_seconds() * 1000),
    )
    ceremony_id = uuid4()
    db.add(
        Ceremony(
            id=ceremony_id,
            kind=CeremonyKind.SIGN_IN if session is None else CeremonyKind.REAUTHENTICATE,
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
        result = await db.scalars(
            delete(Ceremony)
            .where(Ceremony.id == identifier, Ceremony.kind == kind)
            .returning(Ceremony)
        )
        ceremony = result.one_or_none()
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
) -> None:
    """Bind the verified passkey and consume the grant in a single transaction."""
    if (
        ceremony.grant_digest is None
        or ceremony.account_id is None
        or ceremony.account_name is None
    ):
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

    grant = await current_grant(db, ceremony.grant_digest, workspaces)
    if await db.get(Passkey, verified.credential_id) is not None:
        raise IdentityConflict()

    if grant.kind == GrantKind.RECOVERY:
        await _replace_credentials(db, grant, ceremony.account_id)
    else:
        await _enroll_account(db, grant, ceremony.account_id, ceremony.account_name, workspaces)

    db.add(
        Passkey(
            id=verified.credential_id,
            account_id=ceremony.account_id,
            public_key=verified.credential_public_key,
            sign_count=verified.sign_count,
        )
    )
    await db.delete(grant)


async def _enroll_account(
    db: AsyncSession, grant: Grant, account_id: UUID, name: str, workspaces: WorkspaceOperations
) -> None:
    db.add(Account(id=account_id, name=name))
    await db.flush()
    if grant.kind == GrantKind.BOOTSTRAP:
        invitation = None
    elif (
        grant.kind == GrantKind.INVITE and grant.workspace_id is not None and grant.role is not None
    ):
        invitation = Invitation(grant.workspace_id, grant.role)
    else:
        raise AuthenticationFailed()
    await workspaces.enroll(db, account_id, invitation)


async def _replace_credentials(db: AsyncSession, grant: Grant, account_id: UUID) -> None:
    if grant.account_id != account_id or grant.notification_address is None:
        raise AuthenticationFailed()
    await db.execute(delete(Passkey).where(Passkey.account_id == account_id))
    await db.execute(delete(Session).where(Session.account_id == account_id))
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
) -> str:
    """Verify against the stored credential and rotate the session on reauthentication."""
    try:
        credential = parse_authentication_credential_json(credential_json)
        _check_top_level(credential.response.client_data_json)
    except _UNTRUSTED_CREDENTIAL_ERRORS as exc:
        raise AuthenticationFailed() from exc
    account_id = await db.scalar(select(Passkey.account_id).where(Passkey.id == credential.raw_id))
    if account_id is None:
        raise AuthenticationFailed()
    _check_assertion_scope(account_id, credential.response.user_handle, ceremony, session)

    try:
        await active_account(db, account_id)
    except AuthenticationRequired as exc:
        raise AuthenticationFailed() from exc
    passkey = await db.get(Passkey, credential.raw_id)
    if passkey is None:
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
    if session is not None:
        # Keep the original absolute lifetime when renewing proof of presence.
        token = await _rotate_session(db, session)
    else:
        token = create_session(db, account_id)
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


async def _rotate_session(db: AsyncSession, session: Session) -> str:
    token, key = issue_secret()
    db.add(
        Session(
            digest=key,
            account_id=session.account_id,
            created_at=session.created_at,
            last_seen_at=now(),
            verified_at=now(),
        )
    )
    await db.delete(session)
    return token
