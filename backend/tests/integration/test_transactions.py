"""Exercise the application transaction boundary against disposable PostgreSQL."""

import asyncio
from contextlib import asynccontextmanager

import pytest
from app.platform.database import DataIntegrityError, transaction
from app.platform.http.database import get_session
from psycopg.errors import UniqueViolation
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from .database import database, engine

session_scope = asynccontextmanager(get_session)


@pytest.mark.integration
def test_commit_rollback_and_session_reuse() -> None:
    """A rejected transaction leaves only committed rows visible to other sessions."""
    asyncio.run(_exercise_transactions())


async def _insert_duplicate(writer: AsyncSession) -> None:
    async with transaction(writer):
        await writer.execute(text("INSERT INTO transaction_probe VALUES (2)"))
        await writer.execute(text("INSERT INTO transaction_probe VALUES (1)"))


async def _exercise_transactions() -> None:
    try:
        async with session_scope(database) as writer:
            async with transaction(writer):
                await writer.execute(
                    text("CREATE TABLE transaction_probe (id integer PRIMARY KEY)")
                )
                await writer.execute(text("INSERT INTO transaction_probe VALUES (1)"))

            with pytest.raises(DataIntegrityError) as raised:
                await _insert_duplicate(writer)

            cause = raised.value.__cause__
            assert isinstance(cause, IntegrityError)
            assert isinstance(cause.orig, UniqueViolation)
            assert not writer.in_transaction()

            async with transaction(writer):
                await writer.execute(text("INSERT INTO transaction_probe VALUES (3)"))

        async with session_scope(database) as reader, transaction(reader):
            rows = await reader.scalars(text("SELECT id FROM transaction_probe ORDER BY id"))
            assert rows.all() == [1, 3]
    finally:
        await engine.dispose()


@pytest.mark.integration
def test_cancelled_request_releases_connection() -> None:
    """Cancel during a transaction, then reuse the pool without a pending write."""

    async def run() -> None:
        started = asyncio.Event()

        async def request() -> None:
            async with session_scope(database) as session, transaction(session):
                await session.execute(text("CREATE TABLE cancellation_probe (id integer)"))
                started.set()
                await asyncio.Event().wait()

        try:
            async with asyncio.TaskGroup() as tasks:
                pending = tasks.create_task(request())
                await started.wait()
                pending.cancel()
            assert pending.cancelled()
            async with engine.connect() as connection:
                assert (
                    await connection.scalar(text("SELECT to_regclass('cancellation_probe')"))
                    is None
                )
        finally:
            await engine.dispose()

    asyncio.run(run())
