"""Profile operations independent of workspace membership."""

from app.modules.accounts.schemas import EmailConfirmation, EmailRequest, ProfileUpdate
from app.modules.identity.dependencies import Database, IdentityRoute, SessionToken
from app.modules.identity.public import (
    AuthenticationFailed,
    AuthenticationRateLimited,
    AuthenticationRequired,
    EmailDeliveryFailed,
    EmailStatus,
    EmailUnavailable,
    FreshAuthenticationRequired,
    IdentityConflict,
    confirm_email,
    email_status,
    rename_current_account,
    request_email,
)
from app.platform.database import transaction
from app.platform.exceptions import raises
from app.platform.http.observability import operation
from fastapi import APIRouter


def account_router() -> APIRouter:
    """Build the signed-in account routes."""
    router = APIRouter(prefix="/accounts", tags=["Accounts"], route_class=IdentityRoute)

    @router.patch("/me", status_code=204, dependencies=[operation("account.rename")])
    @raises(AuthenticationRequired, IdentityConflict)
    async def update_profile(body: ProfileUpdate, db: Database, token: SessionToken) -> None:
        """Change the session owner's name across all workspaces."""
        async with transaction(db):
            await rename_current_account(db, token, body.expected_account_id, body.name)

    @router.get("/me/email", dependencies=[operation("account.email.read")])
    @raises(AuthenticationRequired)
    async def get_profile_email(db: Database, token: SessionToken) -> EmailStatus:
        """Read private email status separately from sessions and membership lists."""
        return await email_status(db, token)

    @router.post(
        "/me/email/confirm", status_code=204, dependencies=[operation("account.email.confirm")]
    )
    @raises(
        AuthenticationRequired,
        FreshAuthenticationRequired,
        AuthenticationFailed,
        AuthenticationRateLimited,
        EmailDeliveryFailed,
        IdentityConflict,
        EmailUnavailable,
    )
    async def confirm_profile_email(
        body: EmailConfirmation, db: Database, token: SessionToken
    ) -> None:
        """Confirm the latest code without accepting a client-supplied destination."""
        await confirm_email(db, token, body.expected_account_id, body.code)

    @router.post(
        "/me/email/request", status_code=204, dependencies=[operation("account.email.request")]
    )
    @raises(
        AuthenticationRequired,
        FreshAuthenticationRequired,
        IdentityConflict,
        EmailUnavailable,
        AuthenticationRateLimited,
        EmailDeliveryFailed,
    )
    async def request_profile_email(body: EmailRequest, db: Database, token: SessionToken) -> None:
        """Send a new proof without reserving or revealing another account's address."""
        await request_email(db, token, body.expected_account_id, body.email)

    return router
