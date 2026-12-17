"""Profile operations independent of workspace membership."""

from app.modules.accounts.schemas import ProfileUpdate
from app.modules.identity.dependencies import Database, IdentityRoute, SessionToken
from app.modules.identity.public import (
    AuthenticationRequired,
    IdentityConflict,
    rename_current_account,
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

    return router
