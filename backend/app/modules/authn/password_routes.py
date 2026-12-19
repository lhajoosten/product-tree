"""Password login and step-up share the same two-step protocol."""

from uuid import UUID

from app.modules.authn.attempts import limit_attempts
from app.modules.authn.contracts import SessionClient
from app.modules.authn.dependencies import (
    Browser,
    BrowserSessionContext,
    Database,
    MailDelivery,
    session_cookie,
    set_session,
    source,
)
from app.modules.authn.exceptions import (
    AuthenticationFailed,
    AuthenticationRateLimited,
    AuthenticationUnavailable,
    PasswordRejected,
)
from app.modules.authn.methods.password_login import (
    PasswordCredentials,
    PasswordVerification,
    Purpose,
    cancel_login,
    finish_login,
    login_enabled,
    start_login,
)
from app.modules.authn.proofs.password_reset import deliver_reset, reset_password
from app.modules.authn.schemas import Token
from app.modules.authn.sessions import device_label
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
    reset_routes(router)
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
        browser: BrowserSessionContext,
        db: Database,
    ) -> Challenge:
        """Set a short-lived browser binding, never a partial session."""
        identifier, binding = await start_login(
            db,
            source(request),
            browser.token,
            PasswordCredentials(body.purpose, body.email, body.password),
        )
        response.set_cookie(
            session_cookie(browser.config) + "_challenge",
            binding,
            secure=browser.config.secure,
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
        browser: BrowserSessionContext,
        db: Database,
    ) -> None:
        """Exchange a valid second factor for an ordinary browser session."""
        name = session_cookie(browser.config) + "_challenge"
        value = await finish_login(
            db,
            source(request),
            PasswordVerification(
                body.challenge_id, body.purpose, request.cookies.get(name, ""), body.code
            ),
            SessionClient(browser.token, device_label(request.headers.get("user-agent", ""))),
        )
        response.delete_cookie(name, secure=browser.config.secure, httponly=True, samesite="strict")
        set_session(response, browser.config, value)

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


class ResetRequest(BaseModel, extra="forbid"):
    """Request a link without confirming whether an address is registered."""

    email: EmailStr = Field(max_length=254)


class ResetConfirmation(BaseModel, extra="forbid"):
    """A fresh authenticator proof is required alongside the reset token."""

    token: Token = Field(repr=False)
    password: str = Field(min_length=1, max_length=256, repr=False)
    code: str = Field(pattern=r"^[0-9]{6}$", repr=False)


def reset_routes(router: APIRouter) -> None:
    """Only explicit POST actions may request or consume a link."""

    @router.post(
        "/password/reset/request", status_code=204, dependencies=[operation("auth.reset.request")]
    )
    @raises(AuthenticationRateLimited)
    async def request_reset(
        body: ResetRequest,
        request: Request,
        config: Browser,
        db: Database,
        delivery: MailDelivery,
    ) -> None:
        """Bound requests before scheduling any account-specific work."""
        await limit_attempts(db, "reset-peer", source(request), limit=12)
        await limit_attempts(db, "reset-email", body.email.casefold(), limit=3)
        delivery.tasks.add_task(
            deliver_reset, delivery.database.sessions, body.email, config.origin
        )

    @router.post(
        "/password/reset/confirm", status_code=204, dependencies=[operation("auth.reset.confirm")]
    )
    @raises(
        AuthenticationRateLimited, AuthenticationFailed, AuthenticationUnavailable, PasswordRejected
    )
    async def confirm_reset(
        body: ResetConfirmation, request: Request, config: Browser, db: Database
    ) -> None:
        """Require normal sign-in after the replacement."""
        await reset_password(db, source(request), body.token, body.password, body.code)
