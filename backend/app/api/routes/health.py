"""Health check routes for the application."""

from fastapi import APIRouter
from pydantic.dataclasses import dataclass

router = APIRouter(tags=["Health"])


@dataclass
class HealthStatus:
    """Represents the health status of the application."""

    code: int
    status: str


@router.get("/")
async def health() -> HealthStatus:
    """Health check endpoint.

    Returns a simple status message indicating the health of the application.

    Returns:
        HealthStatus: The health status of the application.
    """
    return HealthStatus(code=200, status="ok")


@router.get("/ready")
async def ready() -> HealthStatus:
    """Readiness check endpoint.

    Returns a simple status message indicating the readiness of the application.

    Returns:
        HealthStatus: The readiness status of the application.
    """
    return HealthStatus(code=200, status="ok")


@router.get("/live")
async def live() -> HealthStatus:
    """Liveness check endpoint.

    Returns a simple status message indicating the liveness of the application.

    Returns:
        HealthStatus: The liveness status of the application.
    """
    return HealthStatus(code=200, status="ok")
