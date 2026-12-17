"""Profile operations target only the authenticated account, independent of membership."""

from dataclasses import dataclass
from uuid import UUID

from app.modules.authn.public import pending_address, verify_session
from app.modules.identity.public import IdentityConflict, rename_account, verified_address
from app.platform.database import transaction
from sqlalchemy.ext.asyncio import AsyncSession


async def rename_current_account(
    db: AsyncSession, token: str | None, expected_account_id: UUID, name: str
) -> None:
    """Check tab ownership under the same lock used for the name change."""
    async with transaction(db):
        principal = await verify_session(db, token)
        if principal.id != expected_account_id:
            raise IdentityConflict()
        await rename_account(db, principal.id, name)


@dataclass(frozen=True)
class EmailStatus:
    """Only the currently signed-in account can read this projection."""

    account_id: UUID
    verified: str | None
    pending: str | None


async def email_status(db: AsyncSession, token: str | None) -> EmailStatus:
    """Omit expired claims even before scheduled cleanup."""
    async with transaction(db):
        principal = await verify_session(db, token)
        verified = await verified_address(db, principal.id)
        pending = await pending_address(db, principal)
        return EmailStatus(principal.id, verified, pending)
