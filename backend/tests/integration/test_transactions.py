"""Exercise the application transaction boundary against disposable PostgreSQL."""

import asyncio
from contextlib import asynccontextmanager

import pytest
from app.core.database import DataIntegrityError, engine, get_session, transaction
from psycopg.errors import UniqueViolation
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

session_scope = asynccontextmanager(get_session)


@pytest.mark.integration
def test_commit_rollback_and_session_reuse() -> None:
    """A rejected transaction leaves only committed rows visible to other sessions."""
    if engine.url.database != "product_tree_test" or engine.url.username != "test_runner":
        pytest.fail("Disposable PostgreSQL required. Run task backend:test-integration.")

    asyncio.run(_exercise_transactions())


async def _insert_duplicate(writer: AsyncSession) -> None:
    async with transaction(writer):
        await writer.execute(text("INSERT INTO transaction_probe VALUES (2)"))
        await writer.execute(text("INSERT INTO transaction_probe VALUES (1)"))


async def _exercise_transactions() -> None:
    try:
        async with session_scope() as writer:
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

        async with session_scope() as reader, transaction(reader):
            rows = await reader.scalars(text("SELECT id FROM transaction_probe ORDER BY id"))
            assert rows.all() == [1, 3]
    finally:
        await engine.dispose()
