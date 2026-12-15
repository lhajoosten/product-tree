"""Verify connection limits with the configured PostgreSQL driver."""

import asyncio

import pytest
from app.platform.config import Settings
from app.platform.database import create_database_engine
from sqlalchemy import text
from sqlalchemy.exc import TimeoutError as PoolTimeoutError


@pytest.mark.integration
def test_pool_capacity_and_recovery(monkeypatch: pytest.MonkeyPatch) -> None:
    """A full pool times out and becomes usable again after check-in."""
    monkeypatch.setenv("DATABASE_POOL_SIZE", "1")
    monkeypatch.setenv("DATABASE_MAX_OVERFLOW", "0")
    monkeypatch.setenv("DATABASE_POOL_TIMEOUT_SECONDS", "0.05")
    database = create_database_engine(Settings())

    async def run() -> None:
        try:
            async with database.connect(), asyncio.timeout(3):
                with pytest.raises(PoolTimeoutError):
                    await database.connect()
            async with database.connect() as connection:
                assert await connection.scalar(text("SELECT 1")) == 1
        finally:
            await database.dispose()

    asyncio.run(run())
