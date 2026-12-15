"""Shared transport enforcement for browser identity and workspace routes."""

from typing import Annotated

from app.api.registry import registry
from app.identity.config import BrowserIdentity, configured_browser_identity
from app.identity.errors import AuthenticationUnavailable, RequestOriginRejected
from app.platform.config import settings
from app.platform.database import DatabaseError, DataIntegrityError, get_session
from app.platform.exceptions import ApplicationException
from fastapi import Depends, Request, Response
from fastapi.routing import APIRoute
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send


class IdentityRoute(APIRoute):
    """Mark private responses, including those produced by exception handlers."""


def private_responses(app: ASGIApp) -> ASGIApp:
    """Apply cache policy outside Starlette's server error handler."""

    async def dispatch(scope: Scope, receive: Receive, send: Send) -> None:
        async def send_private(message: Message) -> None:
            if message["type"] == "http.response.start" and isinstance(
                scope.get("route"), IdentityRoute
            ):
                MutableHeaders(scope=message)["Cache-Control"] = "no-store"
            await send(message)

        await app(scope, receive, send_private)

    return dispatch


def identity_responses(
    *errors: type[ApplicationException], validation: bool = False
) -> dict[int | str, dict[str, object]]:
    """Every identity endpoint requires browser configuration and a transaction."""
    return registry.responses(
        AuthenticationUnavailable, DatabaseError, DataIntegrityError, *errors, validation=validation
    )


async def _configuration(request: Request) -> BrowserIdentity:
    config = configured_browser_identity(settings)
    if config is None:
        raise AuthenticationUnavailable()
    if request.method not in {"GET", "HEAD", "OPTIONS"} and request.headers.getlist("origin") != [
        config.origin
    ]:
        raise RequestOriginRejected()
    return config


type Browser = Annotated[BrowserIdentity, Depends(_configuration)]
type Database = Annotated[AsyncSession, Depends(get_session)]


def session_cookie(config: BrowserIdentity) -> str:
    """Use a host-only prefixed cookie when the browser origin is HTTPS."""
    return "__Host-pt_session" if config.secure else "pt_session"


async def _session_token(request: Request, config: Browser) -> str | None:
    """Extract the cookie after origin checks without starting a database transaction."""
    return request.cookies.get(session_cookie(config))


type SessionToken = Annotated[str | None, Depends(_session_token)]


def source(request: Request) -> str:
    """Use the ASGI peer, as resolved by the server's trusted proxy policy."""
    return request.client.host if request.client else "unknown"


def set_session(response: Response, config: BrowserIdentity, token: str) -> None:
    """Attach the opaque session to the same-origin browser."""
    response.set_cookie(
        session_cookie(config),
        token,
        secure=config.secure,
        httponly=True,
        samesite="lax",
        path="/",
    )


def clear_session(response: Response, config: BrowserIdentity) -> None:
    """Expire the cookie with the same scope as issuance."""
    response.delete_cookie(
        session_cookie(config), secure=config.secure, httponly=True, samesite="lax", path="/"
    )
