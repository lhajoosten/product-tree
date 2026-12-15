"""Hooks for the backend application."""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from app.migrations.runner import upgrade_database
from app.platform.config import settings
from app.platform.database import database_engine, session_factory
from app.platform.http.database import Database
from app.platform.observability.database import observe_database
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
    async with (
        database_engine(settings) as engine,
        migration_lifespan(engine),
        telemetry_lifespan(settings) as telemetry,
    ):
        with observe_database(engine, telemetry):
            yield {"database": Database(engine, session_factory(engine)), "telemetry": telemetry}
