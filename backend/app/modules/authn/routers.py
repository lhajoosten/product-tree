"""Browser enrollment, passkey sign-in, and session endpoints."""

from app.modules.authn import services
from app.modules.authn.attempts import limit_attempts
from app.modules.authn.contracts import CeremonyProof, SessionClient, WorkspaceOperations
from app.modules.authn.dependencies import (
    Browser,
    BrowserSessionContext,
    Database,
    IdentityRoute,
    MailDelivery,
    SessionToken,
    clear_session,
    set_session,
    source,
)
from app.modules.authn.exceptions import (
    AuthenticationFailed,
    AuthenticationRateLimited,
    AuthenticationRequired,
)
from app.modules.authn.methods.webauthn import Options
from app.modules.authn.password_routes import password_routes
from app.modules.authn.proofs import guided_recovery, registration
from app.modules.authn.proofs.recovery_codes import IssuedCodes
from app.modules.authn.schemas import (
    AccountSummary,
    CeremonyFinish,
    GrantToken,
    RegistrationStart,
    SessionSummary,
    WorkspaceSummary,
)
from app.modules.authn.sessions import device_label
from app.modules.authn.setup_routes import setup_routes
from app.modules.authz.public import PermissionDenied
from app.modules.identity.public import IdentityConflict
from app.platform.exceptions import raises
from app.platform.http.observability import operation
from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, EmailStr, Field

_REGISTRATION = (
    AuthenticationRateLimited,
    AuthenticationFailed,
    AuthenticationRequired,
    PermissionDenied,
    IdentityConflict,
)


def authentication_router(workspaces: WorkspaceOperations) -> APIRouter:
    """Bind the workspace operations supplied by the application."""
    router = APIRouter(
        prefix="/auth",
        tags=["Authentication"],
        route_class=IdentityRoute,
    )

    @router.get(
        "/session",
        dependencies=[operation("auth.session.read")],
    )
    @raises(AuthenticationRequired)
    async def get_browser_session(db: Database, token: SessionToken) -> SessionSummary:
        """Return the active account and only its current workspaces."""
        account, visible, fresh = await services.read_session(db, token, workspaces)
        return SessionSummary(
            account=AccountSummary(id=account.id, name=account.name),
            workspaces=[
                WorkspaceSummary(id=item.id, name=item.name, role=item.role) for item in visible
            ],
            freshly_verified=fresh,
        )

    @router.delete(
        "/session",
        dependencies=[operation("auth.logout")],
        status_code=204,
    )
    async def logout(
        token: SessionToken, response: Response, db: Database, config: Browser
    ) -> None:
        """Invalidate the server-side session and clear its browser cookie."""
        await services.logout(db, token)
        clear_session(response, config)

    @router.post(
        "/registration/options",
        dependencies=[operation("auth.registration.start")],
    )
    @raises(*_REGISTRATION)
    async def start_registration(
        body: RegistrationStart, request: Request, db: Database, config: Browser
    ) -> Options:
        """Start passkey enrollment or replacement using an authorized grant."""
        return await registration.start_registration(
            db,
            config,
            source(request),
            registration.RegistrationRequest(body.token, body.name, body.purpose),
            workspaces,
        )

    @router.post(
        "/registration/verify",
        dependencies=[operation("auth.registration.complete")],
        status_code=204,
    )
    @raises(*_REGISTRATION)
    async def complete_registration(
        body: CeremonyFinish, request: Request, db: Database, config: Browser
    ) -> None:
        """Register a passkey without issuing a signed-in session."""
        await registration.complete_registration(
            db,
            config,
            source(request),
            CeremonyProof(body.ceremony_id, body.credential_json),
            workspaces,
        )

    @router.post(
        "/sign-in/options",
        dependencies=[operation("auth.sign_in.start")],
    )
    @raises(AuthenticationRateLimited)
    async def start_sign_in(request: Request, db: Database, config: Browser) -> Options:
        """Start a discoverable-passkey assertion."""
        return await services.start_sign_in(db, config, source(request))

    @router.post(
        "/sign-in/verify",
        dependencies=[operation("auth.sign_in.complete")],
        status_code=204,
    )
    @raises(AuthenticationRateLimited, AuthenticationFailed)
    async def complete_sign_in(
        body: CeremonyFinish,
        request: Request,
        response: Response,
        browser: BrowserSessionContext,
        db: Database,
    ) -> None:
        """Issue a fresh session after the current passkey has been verified."""
        token = await services.complete_sign_in(
            db,
            browser.config,
            source(request),
            CeremonyProof(body.ceremony_id, body.credential_json),
            SessionClient(browser.token, device_label(request.headers.get("user-agent", ""))),
        )
        set_session(response, browser.config, token)

    @router.post(
        "/reauthentication/options",
        dependencies=[operation("auth.reauthentication.start")],
    )
    @raises(AuthenticationRateLimited, AuthenticationRequired)
    async def start_reauthentication(
        request: Request, previous: SessionToken, db: Database, config: Browser
    ) -> Options:
        """Bind the proof of presence to the active browser session."""
        return await services.start_reauthentication(db, config, source(request), previous)

    @router.post(
        "/reauthentication/verify",
        dependencies=[operation("auth.reauthentication.complete")],
        status_code=204,
    )
    @raises(AuthenticationRateLimited, AuthenticationFailed, AuthenticationRequired)
    async def complete_reauthentication(
        body: CeremonyFinish,
        request: Request,
        response: Response,
        browser: BrowserSessionContext,
        db: Database,
    ) -> None:
        """Rotate the authenticated session after fresh user verification."""
        token = await services.complete_reauthentication(
            db,
            browser.config,
            source(request),
            CeremonyProof(body.ceremony_id, body.credential_json),
            browser.token,
        )
        set_session(response, browser.config, token)

    recovery_routes(router, workspaces)
    setup_routes(router, workspaces)
    password_routes(router)
    return router


class RecoveryRequest(BaseModel, extra="forbid"):
    """Request a proof sent to the existing address."""

    email: EmailStr = Field(max_length=254)


class RecoveryProof(GrantToken, extra="forbid"):
    """Pair a mailbox proof with a single unused backup."""

    code: str = Field(min_length=1, max_length=80, repr=False)


def recovery_routes(router: APIRouter, workspaces: WorkspaceOperations) -> None:
    """These routes never create a browser session."""

    @router.post(
        "/recovery/request", status_code=204, dependencies=[operation("auth.recovery.request")]
    )
    @raises(AuthenticationRateLimited)
    async def request_recovery(
        body: RecoveryRequest,
        request: Request,
        config: Browser,
        db: Database,
        delivery: MailDelivery,
    ) -> None:
        """Limit attempts even for unknown addresses."""
        await limit_attempts(db, "link-peer", source(request), limit=12)
        await limit_attempts(db, "link-email", body.email.casefold(), limit=3)
        delivery.tasks.add_task(
            guided_recovery.deliver_link, delivery.database.sessions, body.email, config.origin
        )

    @router.post("/recovery/redeem", dependencies=[operation("auth.recovery.redeem")])
    @raises(AuthenticationRateLimited, AuthenticationFailed)
    async def redeem_recovery(
        body: RecoveryProof, request: Request, config: Browser, db: Database
    ) -> GrantToken:
        """Authorize replacement only."""
        return GrantToken(
            token=await guided_recovery.redeem(db, source(request), body.token, body.code)
        )

    @router.post("/recovery/verify", dependencies=[operation("auth.recovery.verify")])
    @raises(*_REGISTRATION)
    async def verify_recovery(
        body: CeremonyFinish, request: Request, db: Database, config: Browser
    ) -> IssuedCodes:
        """Return new codes only after a complete replacement."""
        return await registration.complete_recovery(
            db,
            config,
            source(request),
            CeremonyProof(body.ceremony_id, body.credential_json),
            workspaces,
        )
