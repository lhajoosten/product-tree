"""Share one transaction and migration lock across startup and CLI upgrades."""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import Connection, text
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

SCRIPT_LOCATION = Path(__file__).parent


@asynccontextmanager
async def migration_connection(engine: AsyncEngine) -> AsyncGenerator[AsyncConnection]:
    """Lock before reading Alembic state. Commit or rollback releases the lock."""
    async with engine.begin() as connection:
        await connection.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended('product-tree:migrations', 0))")
        )
        yield connection


def migration_config() -> Config:
    """Locate packaged revisions independently of the current directory."""
    config = Config()
    config.set_main_option("script_location", str(SCRIPT_LOCATION))
    return config


def _upgrade(connection: Connection) -> None:
    config = migration_config()
    config.attributes["connection"] = connection
    command.upgrade(config, "head")


async def upgrade_database(engine: AsyncEngine) -> None:
    """Finish the upgrade transaction before serving any requests."""
    async with migration_connection(engine) as connection:
        await connection.run_sync(_upgrade)
