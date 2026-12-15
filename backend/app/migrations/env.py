"""Import identity and product models to register both with Alembic metadata."""

import asyncio

from alembic import context
from app.migrations.runner import migration_connection
from app.modules.identity import entities as entities
from app.modules.identity.config import configured_browser_identity
from app.modules.products.entities import Product as Product
from app.modules.products.tree.entities import Pbi as Pbi
from app.modules.workspaces.entities import Workspace as Workspace
from app.platform.config import settings
from app.platform.database import Base, engine
from sqlalchemy import Connection


def _run(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=Base.metadata)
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
    context.configure(url=settings.database_url, literal_binds=True, target_metadata=Base.metadata)
    with context.begin_transaction():
        context.run_migrations()
elif connection := context.config.attributes.get("connection"):
    _run(connection)
else:
    asyncio.run(_run_cli())
