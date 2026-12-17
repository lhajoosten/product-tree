"""Bound challenge creation and recovery attempts per client connection source."""

from datetime import timedelta

from app.modules.authn.entities import AttemptWindow
from app.modules.authn.exceptions import AuthenticationRateLimited
from app.modules.authn.secrets import digest, now
from app.platform.database import transaction
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession


async def limit_attempts(db: AsyncSession, kind: str, peer: str, *, limit: int) -> None:
    """Atomically count attempts, even if a subsequent operation rolls back.

    Raises AuthenticationRateLimited if the limit is exceeded.
    The `kind` parameter specifies the type of attempt (e.g., "login", "recovery").
    The `peer` parameter identifies the client connection source (e.g., IP address).
    The `limit` parameter sets the maximum allowed attempts within the time window.
    """
    async with transaction(db):
        await count_attempt(db, kind, peer, limit=limit)


async def count_attempt(db: AsyncSession, kind: str, peer: str, *, limit: int) -> None:
    """Count a queued delivery within its existing transaction."""
    window = now().replace(second=0, microsecond=0)
    window -= timedelta(minutes=window.minute % 5)
    statement = insert(AttemptWindow).values(
        kind=kind, peer=digest(peer), window_start=window, count=1
    )
    count = await db.scalar(
        statement.on_conflict_do_update(
            index_elements=[AttemptWindow.kind, AttemptWindow.peer, AttemptWindow.window_start],
            set_={"count": AttemptWindow.count + 1},
            where=AttemptWindow.count < limit,
        ).returning(AttemptWindow.count)
    )
    if count is None:
        raise AuthenticationRateLimited()
