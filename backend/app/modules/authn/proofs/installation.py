"""First-run discovery is read-only. Claiming setup requires an exclusive installation lock."""

from dataclasses import dataclass
from datetime import timedelta
from secrets import compare_digest
from typing import Literal

from app.modules.authn.entities import Grant, UsedInstallationSecret
from app.modules.authn.exceptions import AuthenticationFailed
from app.modules.authn.proofs.grants import (
    initialized,
    installation_digest,
    mail_enabled,
    require_empty_installation,
)
from app.modules.authn.secrets import digest, issue_secret, now
from app.platform.database import transaction
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession


@dataclass(frozen=True)
class Installation:
    """Public first-run state contains no mailbox, credential or account identifiers."""

    mode: Literal["initialized", "locked", "secret", "local", "claimed"]
    email: bool = False


async def _claimed(db: AsyncSession, key: bytes) -> bool:
    if key:
        return await db.get(UsedInstallationSecret, key) is not None
    return (
        await db.scalar(
            select(Grant.digest).where(Grant.kind == "bootstrap", Grant.expires_at > now())
        )
        is not None
    )


async def installation(db: AsyncSession) -> Installation:
    """Never reserve setup on a page load."""
    async with transaction(db):
        if await initialized(db):
            return Installation("initialized")
        key = installation_digest()
        if key is None:
            return Installation("locked")
        if await _claimed(db, key):
            return Installation("claimed")
        return Installation("secret" if key else "local", mail_enabled())


async def claim(db: AsyncSession, secret: str | None) -> Grant:
    """The caller binds this internal grant to a browser in the same transaction."""
    await require_empty_installation(db)
    key = installation_digest()
    if key is None or (key and not compare_digest(key, digest(secret or ""))):
        raise AuthenticationFailed()
    if await _claimed(db, key):
        raise AuthenticationFailed()
    if key:
        db.add(UsedInstallationSecret(digest=key))
    await db.execute(delete(Grant).where(Grant.kind == "bootstrap"))
    _, identifier = issue_secret()
    grant = Grant(
        kind="bootstrap",
        digest=identifier,
        installation_digest=key,
        requires_email=mail_enabled(),
        expires_at=now() + timedelta(hours=1),
    )
    db.add(grant)
    await db.flush()
    return grant
