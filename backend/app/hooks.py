"""Hooks for the backend application."""

from collections.abc import AsyncGenerator
from contextlib import AsyncExitStack, asynccontextmanager

from app.migrations.runner import upgrade_database
from app.platform.config import settings
from app.platform.database import database_engine, session_factory
from app.platform.http.database import Database
from app.platform.observability.database import observe_database
from app.platform.observability.diagnostics import diagnostics
from app.platform.observability.telemetry import Telemetry, telemetry_lifespan
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import AsyncEngine


@asynccontextmanager
async def migration_lifespan(engine: AsyncEngine) -> AsyncGenerator[None]:
    """Gate application startup on a committed schema upgrade."""
    await upgrade_database(engine)
    yield


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncGenerator[dict[str, Database | Telemetry | None]]:
    """Dispose the pool on shutdown and on failed startup."""
    async with AsyncExitStack() as stack:
        stack.enter_context(diagnostics())
        engine = await stack.enter_async_context(database_engine(settings))
        await stack.enter_async_context(migration_lifespan(engine))
        telemetry = await stack.enter_async_context(telemetry_lifespan(settings))
        stack.enter_context(observe_database(engine, telemetry))
        yield {"database": Database(engine, session_factory(engine)), "telemetry": telemetry}
