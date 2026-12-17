"""Profile writes require the current browser session and a valid display name."""

from unittest.mock import patch
from uuid import uuid4

import pytest
from app.main import app
from app.platform.config import settings
from fastapi.testclient import TestClient


@pytest.mark.parametrize(
    ("name", "status"), [("  ", 422), ("x" * 121, 422), (" " + "x" * 120 + " ", 401)]
)
def test_profile_validation(name: str, status: int) -> None:
    """Apply enrollment limits after trimming and keep private responses uncached."""
    origin = "https://product.example.test"
    with (
        patch.object(settings, "auth_origin", origin),
        patch("app.hooks.upgrade_database"),
        TestClient(app) as client,
    ):
        response = client.patch(
            "/api/accounts/me",
            json={"expected_account_id": str(uuid4()), "name": name},
            headers={"Origin": origin},
        )
    assert response.status_code == status
    assert response.headers["Cache-Control"] == "no-store"
