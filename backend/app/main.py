"""Main entry point for the backend application."""

from app.api.routes import health
from app.core.config import settings
from fastapi import FastAPI

app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    debug=settings.debug,
)

app.include_router(health.router, prefix="/api")
