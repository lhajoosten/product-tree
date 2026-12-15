"""Run offline or online migrations against the same application metadata."""

import asyncio

from alembic import context
from app.migrations.metadata import metadata
from app.migrations.runner import migration_connection
from app.modules.identity.config import configured_browser_identity
from app.platform.config import settings
from app.platform.database import engine
from sqlalchemy import Connection


def _run(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=metadata)
    with context.begin_transaction():
        context.run_migrations()


async def _run_cli() -> None:
    try:
        async with migration_connection() as connection:
            await connection.run_sync(_run)
    finally:
        await engine.dispose()


configured_browser_identity(settings)
if context.is_offline_mode():
    context.configure(url=settings.database_url, literal_binds=True, target_metadata=metadata)
    with context.begin_transaction():
        context.run_migrations()
elif connection := context.config.attributes.get("connection"):
    _run(connection)
else:
    asyncio.run(_run_cli())
