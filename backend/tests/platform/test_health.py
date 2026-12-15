"""Health checks for the backend."""

import asyncio
from collections.abc import Iterator
from unittest.mock import AsyncMock, patch

import pytest
from app.main import app
from app.platform.config import settings
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine


@pytest.fixture(autouse=True)
def isolate_database_startup() -> Iterator[None]:
    """Keep HTTP unit tests independent of the PostgreSQL integration suite."""
    with patch("app.hooks.upgrade_database"):
        yield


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
    """Readiness runs a query against the database."""
    connection = AsyncMock(spec=AsyncConnection)
    with patch.object(AsyncEngine, "connect") as connect:
        connect.return_value.__aenter__.return_value = connection
        response = client.get("/api/ready")

    assert response.status_code == 200
    assert response.json() == {"code": 200, "status": "ok"}
    connection.execute.assert_awaited_once()
    assert str(connection.execute.call_args.args[0]) == "SELECT 1"


def test_ready_when_database_connection_fails(client: TestClient) -> None:
    """A PostgreSQL connection error makes the API unready."""
    with patch.object(AsyncEngine, "connect") as connect:
        connect.return_value.__aenter__.side_effect = OperationalError(
            None, None, OSError("Connection refused")
        )
        response = client.get("/api/ready")

    assert response.status_code == 503
    assert response.json() == {"code": 503, "status": "unavailable"}
    assert client.get("/api/live").status_code == 200


@pytest.mark.parametrize("stage", ["execute", "rollback"])
def test_ready_when_database_operation_times_out(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, stage: str
) -> None:
    """Query and transaction cleanup must both finish within the readiness budget."""
    connection = AsyncMock(spec=AsyncConnection)

    async def delayed_operation(*_: object) -> None:
        await asyncio.sleep(0.5)

    monkeypatch.setattr(settings, "database_readiness_timeout_seconds", 0.05)
    getattr(connection, stage).side_effect = delayed_operation
    with patch.object(AsyncEngine, "connect") as connect:
        context = connect.return_value
        context.__aenter__.return_value = connection
        response = client.get("/api/ready")

    assert response.status_code == 503
    assert response.json() == {"code": 503, "status": "unavailable"}
    context.__aexit__.assert_awaited_once()


def test_live(client: TestClient) -> None:
    """Test the liveness endpoint."""
    response = client.get("/api/live")
    assert response.status_code == 200
    assert response.json() == {"code": 200, "status": "ok"}


def test_shutdown_disposes_database_pool() -> None:
    """Dispose the engine pool when the app lifespan ends."""
    with TestClient(app) as client:
        engine = client.app_state["database"].engine
        original_pool = engine.pool
        assert client.get("/api/live").status_code == 200
        assert engine.pool is original_pool

    assert engine.pool is not original_pool
