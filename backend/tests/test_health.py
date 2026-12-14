"""Health checks for the backend."""

from collections.abc import Iterator

import pytest
from app.core.database import engine
from app.main import app
from fastapi.testclient import TestClient


@pytest.fixture
def client() -> Iterator[TestClient]:
    """Run the app lifespan around each health check."""
    with TestClient(app) as test_client:
        yield test_client


def test_health(client: TestClient) -> None:
    """Test the health endpoint."""
    response = client.get("/api/")
    assert response.status_code == 200
    assert response.json() == {"code": 200, "status": "ok"}


def test_ready(client: TestClient) -> None:
    """Test the readiness endpoint."""
    response = client.get("/api/ready")
    assert response.status_code == 200
    assert response.json() == {"code": 200, "status": "ok"}


def test_live(client: TestClient) -> None:
    """Test the liveness endpoint."""
    response = client.get("/api/live")
    assert response.status_code == 200
    assert response.json() == {"code": 200, "status": "ok"}


def test_shutdown_disposes_database_pool() -> None:
    """Dispose the engine pool when the app lifespan ends."""
    original_pool = engine.pool

    with TestClient(app):
        assert engine.pool is original_pool

    assert engine.pool is not original_pool
