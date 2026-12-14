"""Alembic environment for the application and standalone commands."""

import asyncio

from alembic import context
from app.core.config import settings
from app.core.database import engine
from app.identity import models

# Register the ORM metadata for Alembic schema comparison.
from app.migrations.runner import migration_connection
from sqlalchemy import Connection


def _run(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=models.Base.metadata)
    with context.begin_transaction():
        context.run_migrations()


async def _run_cli() -> None:
    try:
        async with migration_connection() as connection:
            await connection.run_sync(_run)
    finally:
        await engine.dispose()


if context.is_offline_mode():
    context.configure(
        url=settings.database_url, literal_binds=True, target_metadata=models.Base.metadata
    )
    with context.begin_transaction():
        context.run_migrations()
elif connection := context.config.attributes.get("connection"):
    _run(connection)
else:
    asyncio.run(_run_cli())
