"""Hooks for the backend application."""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from app.migrations.runner import upgrade_database
from app.platform.config import settings
from app.platform.database import engine
from app.platform.observability.database import observe_database
from app.platform.observability.telemetry import Telemetry, telemetry_lifespan
from fastapi import FastAPI


@asynccontextmanager
async def migration_lifespan() -> AsyncGenerator[None]:
    """Gate application startup on a committed schema upgrade."""
    await upgrade_database()
    yield


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncGenerator[dict[str, Telemetry | None]]:
    """Dispose the pool on shutdown and on failed startup."""
    try:
        async with migration_lifespan(), telemetry_lifespan(settings) as telemetry:
            with observe_database(engine, telemetry):
                yield {"telemetry": telemetry}
    finally:
        await engine.dispose()


def before_request():
    """Hook to run before each request.

    This function is called before processing each incoming request.
    It can be used to perform tasks such as authentication, logging,
    or request modification.

    """
    pass


def after_request():
    """Hook to run after each request.

    This function is called after processing each incoming request.
    It can be used to perform tasks such as logging, response modification,
    or cleanup operations.

    """
    pass
