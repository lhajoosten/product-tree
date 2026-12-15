"""API startup must finish migrations before accepting requests."""

from unittest.mock import patch

import pytest
from app.main import app
from app.platform.config import settings
from app.platform.database import create_database_engine
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError


def test_startup_waits_for_migrations() -> None:
    """Entering the application requires one completed upgrade."""
    with patch("app.hooks.upgrade_database") as upgrade, TestClient(app) as client:
        engine = client.app_state["database"].engine
        upgrade.assert_awaited_once_with(engine)


def test_startup_failure_disposes_pool() -> None:
    """Propagate the original error without yielding a partially initialized API."""
    engine = create_database_engine(settings)
    pool = engine.pool
    failure = OperationalError(None, None, OSError("Database unavailable"))
    with (
        patch("app.platform.database.create_database_engine", return_value=engine),
        patch("app.hooks.upgrade_database", side_effect=failure),
        pytest.raises(OperationalError) as raised,
        TestClient(app),
    ):
        pytest.fail("Startup continued after a migration failure")
    assert raised.value is failure
    assert engine.pool is not pool
