"""Main entry point for the backend application."""

from app.api.errors import handle_data_integrity_error, handle_database_error
from app.api.observability import ObservedAPI
from app.api.routes import health
from app.core.config import settings
from app.core.database import DatabaseError, DataIntegrityError
from app.hooks import lifespan

app = ObservedAPI(
    title=settings.app_name,
    version=settings.app_version,
    debug=settings.debug,
    lifespan=lifespan,
)

app.add_exception_handler(DataIntegrityError, handle_data_integrity_error)
app.add_exception_handler(DatabaseError, handle_database_error)
app.include_router(health.router, prefix="/api")
