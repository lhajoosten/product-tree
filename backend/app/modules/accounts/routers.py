"""Profile operations independent of workspace membership."""

from uuid import UUID

from app.modules.accounts.schemas import (
    CodeReplacement,
    EmailConfirmation,
    EmailRequest,
    PasskeyLabel,
    PasskeyOwner,
    PasskeyRegistration,
    PasswordConfirmation,
    PasswordRemoval,
    PasswordSetup,
    ProfileUpdate,
    SessionOwner,
    SetupReference,
)
from app.modules.accounts.services import EmailStatus, email_status, rename_current_account
from app.modules.authn.dependencies import Browser, Database, IdentityRoute, SessionToken, source
from app.modules.authn.public import (
    ActiveSessions,
    AuthenticationFailed,
    AuthenticationRateLimited,
    AuthenticationRequired,
    AuthenticationUnavailable,
    AuthenticatorSetup,
    CeremonyProof,
    CodeStatus,
    EmailDeliveryFailed,
    FreshAuthenticationRequired,
    IssuedCodes,
    LastPasskeyRequired,
    Options,
    PasskeyEnrollment,
    PasskeyList,
    PasswordRejected,
    PasswordStatus,
    begin_setup,
    cancel_setup,
    code_status,
    complete_passkey,
    confirm_email,
    finish_setup,
    issue_codes,
    list_passkeys,
    list_sessions,
    password_status,
    remove_password,
    rename_passkey,
    request_email,
    revoke_passkey,
    revoke_sessions,
    start_passkey,
)
from app.modules.authn.public import PasswordConfirmation as PasswordSetupConfirmation
from app.modules.identity.public import EmailUnavailable, IdentityConflict
from app.platform.exceptions import raises
from app.platform.http.observability import operation
from fastapi import APIRouter, Request


def account_router() -> APIRouter:
    """Build the signed-in account routes."""
    router = APIRouter(prefix="/accounts", tags=["Accounts"], route_class=IdentityRoute)

    @router.patch("/me", status_code=204, dependencies=[operation("account.rename")])
    @raises(AuthenticationRequired, IdentityConflict)
    async def update_profile(body: ProfileUpdate, db: Database, token: SessionToken) -> None:
        """Change the session owner's name across all workspaces."""
        await rename_current_account(db, token, body.expected_account_id, body.name)

    @router.get("/me/email", dependencies=[operation("account.email.read")])
    @raises(AuthenticationRequired)
    async def get_profile_email(db: Database, token: SessionToken) -> EmailStatus:
        """Read private email status separately from sessions and membership lists."""
        return await email_status(db, token)

    @router.post(
        "/me/email/confirm", status_code=204, dependencies=[operation("account.email.confirm")]
    )
    @raises(
        AuthenticationRequired,
        FreshAuthenticationRequired,
        AuthenticationFailed,
        AuthenticationRateLimited,
        EmailDeliveryFailed,
        IdentityConflict,
        EmailUnavailable,
    )
    async def confirm_profile_email(
        body: EmailConfirmation, db: Database, token: SessionToken
    ) -> None:
        """Confirm the latest code without accepting a client-supplied destination."""
        await confirm_email(db, token, body.expected_account_id, body.code)

    @router.post(
        "/me/email/request", status_code=204, dependencies=[operation("account.email.request")]
    )
    @raises(
        AuthenticationRequired,
        FreshAuthenticationRequired,
        IdentityConflict,
        EmailUnavailable,
        AuthenticationRateLimited,
        EmailDeliveryFailed,
    )
    async def request_profile_email(body: EmailRequest, db: Database, token: SessionToken) -> None:
        """Send a new proof without reserving or revealing another account's address."""
        await request_email(db, token, body.expected_account_id, body.email)

    _passkey_routes(router)
    _session_routes(router)
    _password_routes(router)
    _code_routes(router)
    return router


def _passkey_routes(router: APIRouter) -> None:
    protected = (AuthenticationRequired, FreshAuthenticationRequired, IdentityConflict)

    @router.get("/me/passkeys", dependencies=[operation("account.passkeys.read")])
    @raises(AuthenticationRequired)
    async def get_passkeys(db: Database, token: SessionToken) -> PasskeyList:
        """List private passkey labels and known dates."""
        return await list_passkeys(db, token)

    @router.post("/me/passkeys/options", dependencies=[operation("account.passkeys.start")])
    @raises(*protected, AuthenticationRateLimited)
    async def begin_passkey(
        body: PasskeyOwner, request: Request, db: Database, config: Browser, token: SessionToken
    ) -> Options:
        """Start additional passkey registration without an enrollment grant."""
        return await start_passkey(db, config, token, body.expected_account_id, source(request))

    @router.post(
        "/me/passkeys/verify", status_code=204, dependencies=[operation("account.passkeys.verify")]
    )
    @raises(*protected, AuthenticationFailed)
    async def add_passkey(
        body: PasskeyRegistration, db: Database, config: Browser, token: SessionToken
    ) -> None:
        """Verify and add a credential to the current account."""
        await complete_passkey(
            db,
            config,
            token,
            PasskeyEnrollment(
                body.expected_account_id,
                CeremonyProof(body.ceremony_id, body.credential_json),
                body.label,
            ),
        )

    @router.patch(
        "/me/passkeys/{identifier}",
        status_code=204,
        dependencies=[operation("account.passkeys.rename")],
    )
    @raises(*protected)
    async def update_passkey(
        identifier: UUID, body: PasskeyLabel, db: Database, token: SessionToken
    ) -> None:
        """Rename an existing passkey."""
        await rename_passkey(db, token, body.expected_account_id, identifier, body.label)

    @router.post(
        "/me/passkeys/{identifier}/revoke",
        status_code=204,
        dependencies=[operation("account.passkeys.revoke")],
    )
    @raises(*protected, LastPasskeyRequired)
    async def remove_passkey(
        identifier: UUID, body: PasskeyOwner, db: Database, token: SessionToken
    ) -> None:
        """Prevent future use of a credential while preserving a sign-in method."""
        await revoke_passkey(db, token, body.expected_account_id, identifier)


def _session_routes(router: APIRouter) -> None:
    protected = (AuthenticationRequired, FreshAuthenticationRequired, IdentityConflict)

    @router.get("/me/sessions", dependencies=[operation("account.sessions.read")])
    @raises(AuthenticationRequired)
    async def get_sessions(db: Database, token: SessionToken) -> ActiveSessions:
        """Show active browsers without exposing their authentication secrets."""
        return await list_sessions(db, token)

    @router.post(
        "/me/sessions/{identifier}/revoke",
        status_code=204,
        dependencies=[operation("account.sessions.revoke")],
    )
    @raises(*protected)
    async def remove_session(
        identifier: UUID, body: SessionOwner, db: Database, token: SessionToken
    ) -> None:
        """End one other session, including when it has already signed out."""
        await revoke_sessions(
            db, token, body.expected_account_id, body.expected_session_id, target=identifier
        )

    @router.post(
        "/me/sessions/revoke-others",
        status_code=204,
        dependencies=[operation("account.sessions.revoke_others")],
    )
    @raises(*protected)
    async def remove_other_sessions(body: SessionOwner, db: Database, token: SessionToken) -> None:
        """End every session except the verified browser."""
        await revoke_sessions(
            db, token, body.expected_account_id, body.expected_session_id, target=None
        )


def _password_routes(router: APIRouter) -> None:
    protected = (
        AuthenticationRequired,
        FreshAuthenticationRequired,
        IdentityConflict,
        AuthenticationUnavailable,
    )

    @router.get("/me/password", dependencies=[operation("account.password.read")])
    @raises(AuthenticationRequired)
    async def get_password(db: Database, token: SessionToken) -> PasswordStatus:
        """Read password enrollment status."""
        return await password_status(db, token)

    @router.post("/me/password/setup", dependencies=[operation("account.password.setup")])
    @raises(*protected)
    async def start_password(
        body: PasswordSetup, db: Database, token: SessionToken
    ) -> AuthenticatorSetup:
        """Return the single-display enrollment secret."""
        return await begin_setup(db, token, body.expected_account_id, body.version)

    @router.post(
        "/me/password/confirm",
        status_code=204,
        dependencies=[operation("account.password.confirm")],
    )
    @raises(*protected, AuthenticationFailed, AuthenticationRateLimited, PasswordRejected)
    async def confirm_password(
        body: PasswordConfirmation, db: Database, token: SessionToken
    ) -> None:
        """Confirm an authenticator before replacing a sign-in method."""
        await finish_setup(
            db,
            token,
            body.expected_account_id,
            PasswordSetupConfirmation(body.setup_id, body.password, body.code),
        )

    @router.post(
        "/me/password/cancel", status_code=204, dependencies=[operation("account.password.cancel")]
    )
    @raises(AuthenticationRequired, IdentityConflict)
    async def cancel_password(body: SetupReference, db: Database, token: SessionToken) -> None:
        """Discard the pending setup."""
        await cancel_setup(db, token, body.expected_account_id, body.setup_id)

    @router.post(
        "/me/password/remove", status_code=204, dependencies=[operation("account.password.remove")]
    )
    @raises(*protected)
    async def delete_password(body: PasswordRemoval, db: Database, token: SessionToken) -> None:
        """Remove a confirmed pair only when another method remains."""
        await remove_password(db, token, body.expected_account_id, body.version)


def _code_routes(router: APIRouter) -> None:
    @router.get("/me/recovery-codes", dependencies=[operation("account.codes.read")])
    @raises(AuthenticationRequired)
    async def get_codes(db: Database, token: SessionToken) -> CodeStatus:
        """Return the number of unspent backup codes."""
        return await code_status(db, token)

    @router.post("/me/recovery-codes", dependencies=[operation("account.codes.issue")])
    @raises(AuthenticationRequired, FreshAuthenticationRequired, IdentityConflict)
    async def replace_codes(
        body: CodeReplacement, db: Database, token: SessionToken
    ) -> IssuedCodes:
        """Issue the only plaintext copy of the replacement set."""
        return await issue_codes(db, token, body.expected_account_id, body.generation)
