"""Password login and step-up share the same two-step protocol."""

from uuid import UUID

from app.modules.identity.dependencies import (
    Browser,
    Database,
    SessionToken,
    session_cookie,
    set_session,
    source,
)
from app.modules.identity.exceptions import (
    AuthenticationFailed,
    AuthenticationRateLimited,
    AuthenticationUnavailable,
)
from app.modules.identity.password_login import (
    Purpose,
    cancel_login,
    finish_login,
    login_enabled,
    start_login,
)
from app.modules.identity.sessions import device_label
from app.platform.exceptions import raises
from app.platform.http.observability import operation
from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, EmailStr, Field


class PasswordStart(BaseModel, extra="forbid"):
    """Request a proof without granting access."""

    purpose: Purpose
    email: EmailStr = Field(max_length=254)
    password: str = Field(min_length=1, max_length=256, repr=False)


class Challenge(BaseModel, extra="forbid"):
    """An opaque challenge identifier, useless without the HttpOnly cookie."""

    challenge_id: UUID


class PasswordFinish(Challenge):
    """The purpose cannot change between steps."""

    purpose: Purpose
    code: str = Field(pattern=r"^[0-9]{6}$", repr=False)


def password_routes(router: APIRouter) -> None:
    """Register private, origin-checked endpoints on the identity router."""
    errors = (AuthenticationFailed, AuthenticationRateLimited, AuthenticationUnavailable)

    @router.get("/password", dependencies=[operation("auth.password.available")])
    async def password_enabled() -> bool:
        """Advertise deployment support without revealing any account information."""
        return login_enabled()

    @router.post("/password/start", dependencies=[operation("auth.password.start")])
    @raises(*errors)
    async def password_start(
        body: PasswordStart,
        request: Request,
        response: Response,
        config: Browser,
        db: Database,
        token: SessionToken,
    ) -> Challenge:
        """Set a short-lived browser binding, never a partial session."""
        identifier, binding = await start_login(
            db, source(request), token, body.purpose, body.email, body.password
        )
        response.set_cookie(
            session_cookie(config) + "_challenge",
            binding,
            secure=config.secure,
            httponly=True,
            samesite="strict",
            path="/",
            max_age=300,
        )
        return Challenge(challenge_id=identifier)

    @router.post(
        "/password/verify", status_code=204, dependencies=[operation("auth.password.verify")]
    )
    @raises(*errors)
    async def password_verify(
        body: PasswordFinish,
        request: Request,
        response: Response,
        config: Browser,
        db: Database,
        token: SessionToken,
    ) -> None:
        """Exchange a valid second factor for an ordinary browser session."""
        name = session_cookie(config) + "_challenge"
        value = await finish_login(
            db,
            source(request),
            token,
            request.cookies.get(name, ""),
            body.challenge_id,
            body.purpose,
            body.code,
            device_label(request.headers.get("user-agent", "")),
        )
        response.delete_cookie(name, secure=config.secure, httponly=True, samesite="strict")
        set_session(response, config, value)

    @router.post(
        "/password/cancel", status_code=204, dependencies=[operation("auth.password.cancel")]
    )
    async def password_cancel(
        body: Challenge, request: Request, config: Browser, db: Database
    ) -> None:
        """Cancel the selected challenge without affecting ordinary sessions."""
        await cancel_login(
            db, body.challenge_id, request.cookies.get(session_cookie(config) + "_challenge", "")
        )
