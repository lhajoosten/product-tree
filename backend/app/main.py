"""Main entry point for the backend application."""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from app.api.errors import handle_data_integrity_error, handle_database_error
from app.api.routes import health
from app.core.config import settings
from app.core.database import DatabaseError, DataIntegrityError, engine
from fastapi import FastAPI


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncGenerator[None]:
    """Release pooled database connections on shutdown."""
    try:
        yield
    finally:
        await engine.dispose()


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    debug=settings.debug,
    lifespan=lifespan,
)

app.add_exception_handler(DataIntegrityError, handle_data_integrity_error)
app.add_exception_handler(DatabaseError, handle_database_error)
app.include_router(health.router, prefix="/api")
