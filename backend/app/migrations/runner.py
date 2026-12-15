"""Share one transaction and migration lock across startup and CLI upgrades."""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from pathlib import Path

from alembic import command
from alembic.config import Config
from app.platform.database import engine
from sqlalchemy import Connection, text
from sqlalchemy.ext.asyncio import AsyncConnection

SCRIPT_LOCATION = Path(__file__).parent


@asynccontextmanager
async def migration_connection() -> AsyncGenerator[AsyncConnection]:
    """Lock before reading Alembic state. Commit or rollback releases the lock."""
    async with engine.begin() as connection:
        await connection.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended('product-tree:migrations', 0))")
        )
        yield connection


def _upgrade(connection: Connection) -> None:
    config = Config()
    config.set_main_option("script_location", str(SCRIPT_LOCATION))
    config.attributes["connection"] = connection
    command.upgrade(config, "head")


async def upgrade_database() -> None:
    """Finish the upgrade transaction before serving any requests."""
    async with migration_connection() as connection:
        await connection.run_sync(_upgrade)
