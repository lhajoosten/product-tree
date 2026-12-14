"""HTTP responses for database failures."""

from app.core.observability.recorder import record_error
from app.core.observability.schema import Error
from fastapi import Request, status
from fastapi.responses import JSONResponse


async def handle_data_integrity_error(_: Request, __: Exception) -> JSONResponse:
    """Return a conflict response when data violates a database constraint."""
    record_error(Error(category="conflict", code="data_integrity", handled=True))
    return JSONResponse(
        status_code=status.HTTP_409_CONFLICT,
        content={"detail": "The operation conflicts with a data constraint."},
    )


async def handle_database_error(_: Request, __: Exception) -> JSONResponse:
    """Return a generic response for an unexpected database failure."""
    record_error(Error(category="internal", code="database_error", handled=True))
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "The database operation failed."},
    )
