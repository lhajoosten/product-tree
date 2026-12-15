"""Health check routes for the application."""

from app.platform.database import is_database_ready
from app.platform.http.database import RequestDatabase
from app.platform.http.observability import Recorder
from fastapi import APIRouter, Response, status
from pydantic.dataclasses import dataclass

router = APIRouter(tags=["Health"])


@dataclass
class HealthStatus:
    """Represents the health status of the application."""

    code: int
    status: str


@router.get("/")
async def health(recorder: Recorder) -> HealthStatus:
    """Health check endpoint.

    Returns a simple status message indicating the health of the application.

    Returns:
        HealthStatus: The health status of the application.
    """
    recorder.set_operation("health.check")
    return HealthStatus(code=200, status="ok")


@router.get(
    "/ready",
    responses={
        status.HTTP_503_SERVICE_UNAVAILABLE: {
            "description": "Database is unavailable",
            "model": HealthStatus,
        },
    },
)
async def ready(recorder: Recorder, response: Response, database: RequestDatabase) -> HealthStatus:
    """Report whether PostgreSQL can serve requests."""
    recorder.set_operation("health.readiness")
    if await is_database_ready(database.engine):
        return HealthStatus(code=200, status="ok")

    response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return HealthStatus(code=status.HTTP_503_SERVICE_UNAVAILABLE, status="unavailable")


@router.get("/live")
async def live(recorder: Recorder) -> HealthStatus:
    """Liveness check endpoint.

    Returns a simple status message indicating the liveness of the application.

    Returns:
        HealthStatus: The liveness status of the application.
    """
    recorder.set_operation("health.liveness")
    return HealthStatus(code=200, status="ok")
