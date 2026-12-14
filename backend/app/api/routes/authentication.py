"""Browser enrollment, passkey sign-in, and session endpoints."""

from app.api.errors import HTTPProblem, ValidationProblem
from app.api.identity import (
    Browser,
    Database,
    IdentityRoute,
    clear_session,
    session_cookie,
    set_session,
    source,
)
from app.core.database import transaction
from app.identity.access import AccessRejected, Rejection, browser_session
from app.identity.attempts import limit_attempts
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
    responses={403: {"model": HTTPProblem}, 503: {"model": HTTPProblem}},
)
_OPTIONS_ERRORS: dict[int | str, dict[str, object]] = {
    400: {"model": HTTPProblem},
    429: {"model": HTTPProblem},
}
_CEREMONY_ERRORS: dict[int | str, dict[str, object]] = {
    **_OPTIONS_ERRORS,
    422: {"model": ValidationProblem},
}


@router.get("/session", responses={401: {"model": HTTPProblem}})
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


@router.delete("/session", status_code=204)
async def logout(request: Request, response: Response, db: Database, config: Browser) -> None:
    """Invalidate the server-side session and clear its browser cookie."""
    async with transaction(db):
        try:
            _, session = await browser_session(db, request.cookies.get(session_cookie(config)))
        except AccessRejected as exc:
            if exc.reason != Rejection.SIGN_IN:
                raise
        else:
            await db.delete(session)
    clear_session(response, config)


@router.post("/registration/options", responses={**_CEREMONY_ERRORS, 409: {"model": HTTPProblem}})
async def start_registration(
    body: RegistrationStart, request: Request, db: Database, config: Browser
) -> Options:
    """Start passkey enrollment or replacement using an authorized grant."""
    await limit_attempts(db, "registration_options", source(request), limit=20)
    async with transaction(db):
        return await registration_options(db, config, body.token, body.name)


@router.post(
    "/registration/verify",
    status_code=204,
    responses={**_CEREMONY_ERRORS, 409: {"model": HTTPProblem}},
)
async def complete_registration(
    body: CeremonyFinish, request: Request, db: Database, config: Browser
) -> None:
    """Register a passkey without issuing a signed-in session."""
    await limit_attempts(db, "registration_verify", source(request), limit=20)
    ceremony = await consume_ceremony(db, body.ceremony_id, CeremonyKind.REGISTER)
    async with transaction(db):
        await finish_registration(db, config, ceremony, body.credential_json)


@router.post("/sign-in/options", responses=_OPTIONS_ERRORS)
async def start_sign_in(request: Request, db: Database, config: Browser) -> Options:
    """Start a discoverable-passkey assertion."""
    await limit_attempts(db, "sign_in_options", source(request), limit=60)
    async with transaction(db):
        return await assertion_options(db, config)


@router.post("/sign-in/verify", status_code=204, responses=_CEREMONY_ERRORS)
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
    "/reauthentication/options", responses={**_OPTIONS_ERRORS, 401: {"model": HTTPProblem}}
)
async def start_reauthentication(request: Request, db: Database, config: Browser) -> Options:
    """Bind the proof of presence to the active browser session."""
    await limit_attempts(db, "reauth_options", source(request), limit=60)
    async with transaction(db):
        _, session = await browser_session(db, request.cookies.get(session_cookie(config)))
        return await assertion_options(db, config, session)


@router.post(
    "/reauthentication/verify",
    status_code=204,
    responses={**_CEREMONY_ERRORS, 401: {"model": HTTPProblem}},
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
