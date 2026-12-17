"""Private browser metadata and account-scoped remote sign-out."""

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from app.modules.identity.contracts import Principal
from app.modules.identity.entities import Session
from app.modules.identity.exceptions import IdentityConflict
from app.modules.identity.repositories import browser_session, require_fresh
from app.modules.identity.secrets import IDLE_LIMIT, SESSION_LIMIT
from app.platform.database import transaction
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession


@dataclass(frozen=True)
class ActiveSession:
    """A stable display handle independent of bearer token rotation."""

    id: UUID
    device: str
    current: bool
    created_at: datetime
    last_seen_at: datetime


@dataclass(frozen=True)
class ActiveSessions:
    """Only sessions belonging to the authenticated account."""

    account_id: UUID
    sessions: list[ActiveSession]


def device_label(agent: str) -> str:
    """Keep only broad hints from an untrusted header, never versions or model names."""
    browsers = (
        ("Edg/", "Edge"),
        ("EdgA/", "Edge"),
        ("EdgiOS/", "Edge"),
        ("Firefox/", "Firefox"),
        ("FxiOS/", "Firefox"),
        ("Chrome/", "Chrome"),
        ("CriOS/", "Chrome"),
        ("Safari/", "Safari"),
    )
    platforms = ("Android", "iPhone", "iPad", "Windows", "Macintosh", "Linux")
    browser = next((name for marker, name in browsers if marker in agent), "Browser")
    platform = next((name for name in platforms if name in agent), None)
    if platform == "Macintosh":
        platform = "Mac"
    return f"{browser} on {platform}" if platform else browser


async def list_sessions(db: AsyncSession, token: str | None) -> ActiveSessions:
    """Apply the same absolute and idle cutoffs as authenticated requests."""
    async with transaction(db):
        account, current = await browser_session(db, token)
        timestamp = current.last_seen_at
        is_current = Session.management_id == current.management_id
        rows = await db.execute(
            select(
                Session.management_id,
                Session.device,
                is_current,
                Session.created_at,
                Session.last_seen_at,
            )
            .where(
                Session.account_id == account.id,
                Session.created_at > timestamp - SESSION_LIMIT,
                Session.last_seen_at > timestamp - IDLE_LIMIT,
            )
            .order_by(is_current.desc(), Session.last_seen_at.desc(), Session.management_id)
        )
        return ActiveSessions(account.id, [ActiveSession(*row) for row in rows])


async def revoke_sessions(
    db: AsyncSession,
    token: str | None,
    expected_account: UUID,
    expected_session: UUID,
    *,
    target: UUID | None,
) -> None:
    """Sign out one or all other sessions under the same account lock as authentication."""
    async with transaction(db):
        owner, current = await browser_session(db, token)
        if (
            owner.id != expected_account
            or current.management_id != expected_session
            or target == current.management_id
        ):
            raise IdentityConflict()
        require_fresh(Principal(owner.id, owner.name, current.verified_at))
        statement = delete(Session).where(
            Session.account_id == owner.id, Session.management_id != current.management_id
        )
        if target is not None:
            # Missing and foreign targets are indistinguishable and safe to retry.
            statement = statement.where(Session.management_id == target)
        await db.execute(statement)
