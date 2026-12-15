"""Protect the application database from integration fixtures."""

import pytest
from app.platform.http.database import engine


@pytest.fixture(autouse=True)
def require_disposable_database() -> None:
    """Refuse the development database before any integration scenario runs."""
    if engine.url.database != "product_tree_test" or engine.url.username != "test_runner":
        pytest.fail("Disposable PostgreSQL required. Run task backend:test-integration.")
