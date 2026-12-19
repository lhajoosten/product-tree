"""Passkey ceremonies for sign-in, registration and step-up verification."""

from binascii import Error as Base64Error
from dataclasses import dataclass
from uuid import UUID, uuid4

from app.modules.authn.config import BrowserIdentity
from app.modules.authn.contracts import (
    CeremonyKind,
)
from app.modules.authn.entities import (
    Ceremony,
    Passkey,
    Session,
)
from app.modules.authn.exceptions import AuthenticationFailed, AuthenticationRequired
from app.modules.authn.repositories import (
    AuthenticationReader,
    AuthenticationWriter,
    active_account,
    create_session,
    rotate_session,
)
from app.modules.authn.secrets import CEREMONY_LIMIT, now
from app.modules.identity.public import IdentityConflict
from app.platform.database import transaction
from app.platform.observability.recorder import record_authenticated_user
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


@dataclass(frozen=True)
class AssertionSession:
    """Choose session rotation or new-session issuance after verification."""

    session: Session | None = None
    device: str = "Browser"


async def finish_assertion(
    db: AsyncSession,
    config: BrowserIdentity,
    ceremony: Ceremony,
    credential_json: str,
    target: AssertionSession,
) -> str:
    """Verify against the stored credential and rotate the session on reauthentication."""
    try:
        credential = parse_authentication_credential_json(credential_json)
        _check_top_level(credential.response.client_data_json)
    except _UNTRUSTED_CREDENTIAL_ERRORS as exc:
        raise AuthenticationFailed() from exc
    account_id = await AuthenticationReader(db).credential_owner(credential.raw_id)
    _check_assertion_scope(account_id, credential.response.user_handle, ceremony, target.session)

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
    if target.session is not None:
        # Keep the original absolute lifetime when renewing proof of presence.
        token = rotate_session(target.session)
    else:
        token = create_session(db, account_id, target.device)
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
