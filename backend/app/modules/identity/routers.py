"""Browser enrollment, passkey sign-in, and session endpoints."""

from app.modules.identity import services
from app.modules.identity.contracts import WorkspaceOperations
from app.modules.identity.dependencies import (
    Browser,
    Database,
    IdentityRoute,
    SessionToken,
    clear_session,
    set_session,
    source,
)
from app.modules.identity.exceptions import (
    AuthenticationFailed,
    AuthenticationRateLimited,
    AuthenticationRequired,
    IdentityConflict,
    PermissionDenied,
    RequestOriginRejected,
)
from app.modules.identity.http_errors import identity_responses
from app.modules.identity.schemas import (
    AccountSummary,
    CeremonyFinish,
    RegistrationStart,
    SessionSummary,
    WorkspaceSummary,
)
from app.modules.identity.webauthn import Options
from app.platform.http.observability import operation
from fastapi import APIRouter, Request, Response

_OPTIONS = (RequestOriginRejected, AuthenticationRateLimited)
_VERIFY = (*_OPTIONS, AuthenticationFailed)
_REGISTRATION = identity_responses(
    *_VERIFY, AuthenticationRequired, PermissionDenied, IdentityConflict, validation=True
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
        responses=identity_responses(AuthenticationRequired),
    )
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
        responses=identity_responses(RequestOriginRejected),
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
        responses=_REGISTRATION,
    )
    async def start_registration(
        body: RegistrationStart, request: Request, db: Database, config: Browser
    ) -> Options:
        """Start passkey enrollment or replacement using an authorized grant."""
        return await services.start_registration(
            db, config, source(request), body.token, body.name, body.purpose, workspaces
        )

    @router.post(
        "/registration/verify",
        dependencies=[operation("auth.registration.complete")],
        status_code=204,
        responses=_REGISTRATION,
    )
    async def complete_registration(
        body: CeremonyFinish, request: Request, db: Database, config: Browser
    ) -> None:
        """Register a passkey without issuing a signed-in session."""
        await services.complete_registration(
            db, config, source(request), body.ceremony_id, body.credential_json, workspaces
        )

    @router.post(
        "/sign-in/options",
        dependencies=[operation("auth.sign_in.start")],
        responses=identity_responses(*_OPTIONS),
    )
    async def start_sign_in(request: Request, db: Database, config: Browser) -> Options:
        """Start a discoverable-passkey assertion."""
        return await services.start_sign_in(db, config, source(request))

    @router.post(
        "/sign-in/verify",
        dependencies=[operation("auth.sign_in.complete")],
        status_code=204,
        responses=identity_responses(*_VERIFY, validation=True),
    )
    async def complete_sign_in(
        body: CeremonyFinish,
        request: Request,
        previous: SessionToken,
        response: Response,
        db: Database,
        config: Browser,
    ) -> None:
        """Issue a fresh session after the current passkey has been verified."""
        token = await services.complete_sign_in(
            db, config, source(request), body.ceremony_id, body.credential_json, previous
        )
        set_session(response, config, token)

    @router.post(
        "/reauthentication/options",
        dependencies=[operation("auth.reauthentication.start")],
        responses=identity_responses(*_OPTIONS, AuthenticationRequired),
    )
    async def start_reauthentication(
        request: Request, previous: SessionToken, db: Database, config: Browser
    ) -> Options:
        """Bind the proof of presence to the active browser session."""
        return await services.start_reauthentication(db, config, source(request), previous)

    @router.post(
        "/reauthentication/verify",
        dependencies=[operation("auth.reauthentication.complete")],
        status_code=204,
        responses=identity_responses(*_VERIFY, AuthenticationRequired, validation=True),
    )
    async def complete_reauthentication(
        body: CeremonyFinish,
        request: Request,
        previous: SessionToken,
        response: Response,
        db: Database,
        config: Browser,
    ) -> None:
        """Rotate the authenticated session after fresh user verification."""
        token = await services.complete_reauthentication(
            db, config, source(request), body.ceremony_id, body.credential_json, previous
        )
        set_session(response, config, token)

    return router
