"""Shared transport enforcement for browser identity and workspace routes."""

from typing import Annotated, override

from app.modules.identity.config import BrowserIdentity, configured_browser_identity
from app.modules.identity.exceptions import (
    AuthenticationUnavailable,
    PermissionDenied,
    RequestOriginRejected,
)
from app.platform.config import settings
from app.platform.exceptions import Failures, raises
from app.platform.http.database import get_session
from app.platform.http.errors import ApplicationRoute
from fastapi import Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


class IdentityRoute(ApplicationRoute):
    """Mark private responses, including those produced by exception handlers."""

    @override
    def provider_failures(self, failures: Failures) -> Failures:
        """Only unsafe requests check origin. Keep existing generated union names stable."""
        if RequestOriginRejected not in failures:
            return failures
        applicable = list(failures)
        applicable.remove(RequestOriginRejected)
        if self.methods and self.methods - SAFE_METHODS:
            if PermissionDenied in applicable:
                applicable.insert(applicable.index(PermissionDenied) + 1, RequestOriginRejected)
            else:
                applicable.append(RequestOriginRejected)
        return tuple(applicable)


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


@raises(AuthenticationUnavailable, RequestOriginRejected)
async def _configuration(request: Request) -> BrowserIdentity:
    config = configured_browser_identity(settings)
    if config is None:
        raise AuthenticationUnavailable()
    if request.method not in SAFE_METHODS and request.headers.getlist("origin") != [config.origin]:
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
