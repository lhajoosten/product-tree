"""API startup must finish migrations before accepting requests."""

from unittest.mock import patch

import pytest
from app.main import app
from app.platform.http.database import engine
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError


def test_startup_waits_for_migrations() -> None:
    """Entering the application requires one completed upgrade."""
    with patch("app.hooks.upgrade_database") as upgrade, TestClient(app):
        upgrade.assert_awaited_once_with(engine)


def test_startup_failure_disposes_pool() -> None:
    """Propagate the original error without yielding a partially initialized API."""
    pool = engine.pool
    failure = OperationalError(None, None, OSError("Database unavailable"))
    with (
        patch("app.hooks.upgrade_database", side_effect=failure),
        pytest.raises(OperationalError) as raised,
        TestClient(app),
    ):
        pytest.fail("Startup continued after a migration failure")
    assert raised.value is failure
    assert engine.pool is not pool
