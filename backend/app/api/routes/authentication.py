"""Browser enrollment, passkey sign-in, and session endpoints."""

from app.api.identity import (
    Browser,
    Database,
    IdentityRoute,
    clear_session,
    session_cookie,
    set_session,
    source,
)
from app.api.identity_errors import identity_responses
from app.identity.access import browser_session
from app.identity.attempts import limit_attempts
from app.identity.errors import (
    AuthenticationFailed,
    AuthenticationRateLimited,
    AuthenticationRequired,
    IdentityConflict,
    PermissionDenied,
    RequestOriginRejected,
)
from app.identity.models import CeremonyKind, Membership, Session, Workspace
from app.identity.secrets import FRESH_LIMIT, digest, now
from app.identity.webauthn import (
    Options,
    assertion_options,
    consume_ceremony,
    finish_assertion,
    finish_registration,
    registration_options,
)
from app.platform.database import transaction
from app.platform.http.observability import operation
from app.schemas.identity import (
    AccountSummary,
    CeremonyFinish,
    RegistrationStart,
    SessionSummary,
    WorkspaceSummary,
)
from fastapi import APIRouter, Request, Response
from sqlalchemy import delete, select

router = APIRouter(
    prefix="/auth",
    tags=["Authentication"],
    route_class=IdentityRoute,
)
_OPTIONS = (RequestOriginRejected, AuthenticationRateLimited)
_VERIFY = (*_OPTIONS, AuthenticationFailed)
_REGISTRATION = identity_responses(
    *_VERIFY, AuthenticationRequired, PermissionDenied, IdentityConflict, validation=True
)


@router.get(
    "/session",
    dependencies=[operation("auth.session.read")],
    responses=identity_responses(AuthenticationRequired),
)
async def get_browser_session(request: Request, db: Database, config: Browser) -> SessionSummary:
    """Return the active account and only its current workspaces."""
    async with transaction(db):
        account, session = await browser_session(db, request.cookies.get(session_cookie(config)))
        workspaces = await db.execute(
            select(Workspace, Membership.role)
            .join(Membership, Workspace.id == Membership.workspace_id)
            .where(Membership.account_id == account.id)
            .order_by(Workspace.name, Workspace.id)
        )
        return SessionSummary(
            account=AccountSummary(id=account.id, name=account.name),
            workspaces=[
                WorkspaceSummary(id=workspace.id, name=workspace.name, role=role)
                for workspace, role in workspaces
            ],
            freshly_verified=now() < session.verified_at + FRESH_LIMIT,
        )


@router.delete(
    "/session",
    dependencies=[operation("auth.logout")],
    status_code=204,
    responses=identity_responses(RequestOriginRejected),
)
async def logout(request: Request, response: Response, db: Database, config: Browser) -> None:
    """Invalidate the server-side session and clear its browser cookie."""
    async with transaction(db):
        try:
            _, session = await browser_session(db, request.cookies.get(session_cookie(config)))
        except AuthenticationRequired:
            pass
        else:
            await db.delete(session)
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
    await limit_attempts(db, "registration_options", source(request), limit=20)
    async with transaction(db):
        return await registration_options(db, config, body.token, body.name, body.purpose)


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
    await limit_attempts(db, "registration_verify", source(request), limit=20)
    ceremony = await consume_ceremony(db, body.ceremony_id, CeremonyKind.REGISTER)
    async with transaction(db):
        await finish_registration(db, config, ceremony, body.credential_json)


@router.post(
    "/sign-in/options",
    dependencies=[operation("auth.sign_in.start")],
    responses=identity_responses(*_OPTIONS),
)
async def start_sign_in(request: Request, db: Database, config: Browser) -> Options:
    """Start a discoverable-passkey assertion."""
    await limit_attempts(db, "sign_in_options", source(request), limit=60)
    async with transaction(db):
        return await assertion_options(db, config)


@router.post(
    "/sign-in/verify",
    dependencies=[operation("auth.sign_in.complete")],
    status_code=204,
    responses=identity_responses(*_VERIFY, validation=True),
)
async def complete_sign_in(
    body: CeremonyFinish, request: Request, response: Response, db: Database, config: Browser
) -> None:
    """Issue a fresh session after the current passkey has been verified."""
    await limit_attempts(db, "sign_in_verify", source(request), limit=60)
    ceremony = await consume_ceremony(db, body.ceremony_id, CeremonyKind.SIGN_IN)
    async with transaction(db):
        token = await finish_assertion(db, config, ceremony, body.credential_json)
    current_cookie = request.cookies.get(session_cookie(config))
    if current_cookie is not None:
        # The previous cookie may be for a different account. Avoid holding both account locks.
        async with transaction(db):
            await db.execute(delete(Session).where(Session.digest == digest(current_cookie)))
    set_session(response, config, token)


@router.post(
    "/reauthentication/options",
    dependencies=[operation("auth.reauthentication.start")],
    responses=identity_responses(*_OPTIONS, AuthenticationRequired),
)
async def start_reauthentication(request: Request, db: Database, config: Browser) -> Options:
    """Bind the proof of presence to the active browser session."""
    await limit_attempts(db, "reauth_options", source(request), limit=60)
    async with transaction(db):
        _, session = await browser_session(db, request.cookies.get(session_cookie(config)))
        return await assertion_options(db, config, session)


@router.post(
    "/reauthentication/verify",
    dependencies=[operation("auth.reauthentication.complete")],
    status_code=204,
    responses=identity_responses(*_VERIFY, AuthenticationRequired, validation=True),
)
async def complete_reauthentication(
    body: CeremonyFinish, request: Request, response: Response, db: Database, config: Browser
) -> None:
    """Rotate the authenticated session after fresh user verification."""
    await limit_attempts(db, "reauth_verify", source(request), limit=60)
    ceremony = await consume_ceremony(db, body.ceremony_id, CeremonyKind.REAUTHENTICATE)
    async with transaction(db):
        _, session = await browser_session(db, request.cookies.get(session_cookie(config)))
        token = await finish_assertion(db, config, ceremony, body.credential_json, session)
    set_session(response, config, token)
