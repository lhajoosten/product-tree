"""HTTP responses for database failures."""

from fastapi import Request, status
from fastapi.responses import JSONResponse


async def handle_data_integrity_error(_: Request, __: Exception) -> JSONResponse:
    """Return a conflict response when data violates a database constraint."""
    return JSONResponse(
        status_code=status.HTTP_409_CONFLICT,
        content={"detail": "The operation conflicts with a data constraint."},
    )


async def handle_database_error(_: Request, __: Exception) -> JSONResponse:
    """Return a generic response for an unexpected database failure."""
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "The database operation failed."},
    )
