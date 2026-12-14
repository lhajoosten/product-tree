"""Shared transport enforcement for browser identity and workspace routes."""

from collections.abc import Callable, Coroutine
from typing import Annotated, Any, override

from app.core.config import settings
from app.core.database import get_session
from app.identity.access import AccessRejected, Rejection
from app.identity.config import BrowserIdentity
from fastapi import Depends, HTTPException, Request, Response
from fastapi.routing import APIRoute
from sqlalchemy.ext.asyncio import AsyncSession

_STATUS = {
    Rejection.INVALID: 400,
    Rejection.SIGN_IN: 401,
    Rejection.FORBIDDEN: 403,
    Rejection.NOT_FOUND: 404,
    Rejection.CONFLICT: 409,
    Rejection.RATE_LIMITED: 429,
}
_NO_STORE = {"Cache-Control": "no-store"}


class IdentityRoute(APIRoute):
    """Keep identity responses private and translate expected access failures."""

    @override
    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def route(request: Request) -> Response:
            try:
                response = await handler(request)
            except AccessRejected as exc:
                raise HTTPException(_STATUS[exc.reason], headers=_NO_STORE) from exc
            response.headers.update(_NO_STORE)
            return response

        return route


async def _configuration(request: Request) -> BrowserIdentity:
    config = settings.browser_identity
    if config is None:
        raise HTTPException(503, headers=_NO_STORE)
    if request.method not in {"GET", "HEAD", "OPTIONS"} and request.headers.getlist("origin") != [
        config.origin
    ]:
        raise AccessRejected(Rejection.FORBIDDEN)
    return config


type Browser = Annotated[BrowserIdentity, Depends(_configuration)]
type Database = Annotated[AsyncSession, Depends(get_session)]


def session_cookie(config: BrowserIdentity) -> str:
    """Use a host-only prefixed cookie when the browser origin is HTTPS."""
    return "__Host-pt_session" if config.secure else "pt_session"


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
