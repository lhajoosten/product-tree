"""Origin-checked setup actions, isolated from browser login sessions."""

from typing import Annotated
from uuid import UUID

from app.modules.authn.attempts import limit_attempts
from app.modules.authn.contracts import WorkspaceOperations
from app.modules.authn.dependencies import Browser, Database, SessionToken, session_cookie, source
from app.modules.authn.exceptions import (
    AuthenticationFailed,
    AuthenticationRateLimited,
    AuthenticationRequired,
    AuthenticationUnavailable,
    EmailDeliveryFailed,
    PasswordRejected,
)
from app.modules.authn.methods.password_setup import AuthenticatorSetup
from app.modules.authn.methods.webauthn import Options
from app.modules.authn.proofs import setup_methods
from app.modules.authn.proofs.installation import Installation, installation
from app.modules.authn.proofs.recovery_codes import IssuedCodes
from app.modules.authn.proofs.setup import Setup, SetupStatus
from app.modules.authn.schemas import CeremonyFinish, Name, Token
from app.modules.authz.public import PermissionDenied
from app.modules.identity.public import EmailUnavailable, IdentityConflict
from app.platform.exceptions import raises
from app.platform.http.observability import operation
from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, EmailStr, Field


class InstallationStart(BaseModel, extra="forbid"):
    """Never include the deployment secret in a URL or response."""

    secret: str | None = Field(default=None, max_length=256, repr=False)


class SetupStart(BaseModel, extra="forbid"):
    """An explicit submission of the invitation or first-owner code."""

    token: Token = Field(repr=False)
    name: Name | None = None


class SetupRef(BaseModel, extra="forbid"):
    """Reject stale submissions from another tab."""

    id: UUID


class SetupName(SetupRef):
    """Display name for a new invited account."""

    name: Name
    workspace_name: Name | None = None


class SetupEmail(SetupRef):
    """Mailbox selected for enrollment."""

    email: EmailStr = Field(max_length=254)


class SetupProof(SetupRef):
    """Purpose-bound mailbox challenge."""

    code: str = Field(pattern=r"^[0-9]{8}$", repr=False)


class SetupPasskey(CeremonyFinish, SetupRef):
    """A response bound to the prospective account."""


class SetupPassword(SetupRef):
    """A password alone can never complete registration."""

    setup_id: UUID
    password: str = Field(min_length=1, max_length=256, repr=False)
    code: str = Field(pattern=r"^[0-9]{6}$", repr=False)


def setup_routes(router: APIRouter, workspaces: WorkspaceOperations) -> None:
    """Bind the same restricted setup protocol to both kinds of grant."""
    errors = (AuthenticationFailed, AuthenticationRateLimited, PermissionDenied, IdentityConflict)

    async def context(request: Request, config: Browser, db: Database) -> Setup:
        return Setup(
            db, workspaces, request.cookies.get(session_cookie(config) + "_enrollment", "")
        )

    Context = Annotated[Setup, Depends(context)]

    def bind(response: Response, config: Browser, binding: str | None, age: int) -> None:
        if binding:
            response.set_cookie(
                session_cookie(config) + "_enrollment",
                binding,
                secure=config.secure,
                httponly=True,
                samesite="strict",
                path="/",
                max_age=age,
            )

    @router.post("/setup/installation", dependencies=[operation("auth.setup.installation")])
    @raises(PermissionDenied)
    async def installation_status(ctx: Context) -> Installation:
        """Check first-run availability without reserving the installation."""
        return await installation(ctx.db)

    @router.post("/setup/install", dependencies=[operation("auth.setup.install")])
    @raises(*errors)
    async def install(
        body: InstallationStart, request: Request, response: Response, config: Browser, ctx: Context
    ) -> SetupStatus:
        """Start the one-time setup wizard."""
        await limit_attempts(ctx.db, "install", source(request), limit=5)
        status, binding, age = await ctx.install(body.secret)
        bind(response, config, binding, age)
        return status

    @router.post("/setup/start", dependencies=[operation("auth.setup.start")])
    @raises(*errors)
    async def start_setup(
        body: SetupStart, request: Request, response: Response, config: Browser, ctx: Context
    ) -> SetupStatus:
        """Exchange a valid code for restricted setup state."""
        await limit_attempts(ctx.db, "setup-start", source(request), limit=20)
        status, binding, age = await ctx.start(body.token, body.name)
        bind(response, config, binding, age)
        return status

    @router.post("/setup/name", status_code=204, dependencies=[operation("auth.setup.name")])
    @raises(*errors)
    async def setup_name(body: SetupName, ctx: Context) -> None:
        """Add a display name to an addressed setup."""
        await ctx.set_name(body.id, body.name, body.workspace_name)

    @router.post("/setup/status", dependencies=[operation("auth.setup.status")])
    @raises(PermissionDenied)
    async def setup_status(ctx: Context) -> SetupStatus | None:
        """Resume without exposing live secrets."""
        return await ctx.resume()

    @router.post("/setup/email", status_code=204, dependencies=[operation("auth.setup.email")])
    @raises(*errors, EmailDeliveryFailed)
    async def setup_email(body: SetupEmail, request: Request, ctx: Context) -> None:
        """Send a registration-specific code."""
        await limit_attempts(ctx.db, "setup-peer", source(request), limit=12)
        await ctx.send(body.id, body.email)

    @router.post("/setup/confirm", status_code=204, dependencies=[operation("auth.setup.confirm")])
    @raises(*errors, EmailDeliveryFailed)
    async def confirm_setup_email(body: SetupProof, ctx: Context) -> None:
        """Prove ownership before offering sign-in methods."""
        await ctx.confirm(body.id, body.code)

    @router.post("/setup/passkey/options", dependencies=[operation("auth.setup.options")])
    @raises(*errors, EmailUnavailable)
    async def setup_passkey_options(body: SetupRef, config: Browser, ctx: Context) -> Options:
        """Start a fresh device prompt."""
        return await setup_methods.passkey_options(ctx, body.id, config)

    @router.post("/setup/passkey/verify", dependencies=[operation("auth.setup.passkey")])
    @raises(*errors, EmailUnavailable)
    async def setup_passkey(
        body: SetupPasskey, config: Browser, ctx: Context, request: Request
    ) -> IssuedCodes:
        """Complete a passkey enrollment without starting a session."""
        await limit_attempts(ctx.db, "registration_verify", source(request), limit=20)
        return await setup_methods.finish_passkey(
            ctx, body.id, config, body.ceremony_id, body.credential_json
        )

    @router.post("/setup/authenticator", dependencies=[operation("auth.setup.authenticator")])
    @raises(*errors, EmailUnavailable, AuthenticationUnavailable)
    async def setup_authenticator(body: SetupRef, ctx: Context) -> AuthenticatorSetup:
        """Replace an unconfirmed authenticator."""
        return await setup_methods.authenticator(ctx, body.id)

    @router.post("/setup/password", dependencies=[operation("auth.setup.password")])
    @raises(*errors, EmailUnavailable, AuthenticationUnavailable, PasswordRejected)
    async def setup_password(body: SetupPassword, ctx: Context) -> IssuedCodes:
        """Confirm the authenticator and complete password enrollment."""
        return await setup_methods.finish_password(
            ctx, body.id, body.setup_id, body.password, body.code
        )

    @router.post("/setup/accept", status_code=204, dependencies=[operation("auth.setup.accept")])
    @raises(*errors, AuthenticationRequired)
    async def accept_setup(body: SetupRef, token: SessionToken, ctx: Context) -> None:
        """Explicitly join using an existing signed-in account."""
        await ctx.accept(body.id, token)
