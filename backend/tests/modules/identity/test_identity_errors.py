"""Identity failures use the shared HTTP and wide event contract."""

import json
from unittest.mock import patch

import pytest
from app.main import app
from app.modules.identity.exceptions import AuthenticationRateLimited
from app.platform.config import settings
from app.platform.database import DatabaseContext, DatabaseError
from fastapi.testclient import TestClient


@pytest.mark.parametrize(
    ("method", "path", "status", "code"),
    [
        ("GET", "/api/auth/session", 401, "authentication_required"),
        ("DELETE", "/api/auth/session", 403, "request_origin_rejected"),
        ("GET", "/api/workspaces/invalid", 422, "validation_error"),
    ],
)
def test_identity_failure(
    capsys: pytest.CaptureFixture[str], method: str, path: str, status: int, code: str
) -> None:
    """Return one correlated rejection without caching private responses."""
    with patch("app.hooks.upgrade_database"), TestClient(app) as client:
        response = client.request(method, path)
    event = json.loads(capsys.readouterr().out)
    assert response.status_code == status
    assert response.json()["code"] == event["error"]["code"] == code
    assert response.headers["Cache-Control"] == "no-store"
    assert response.json()["request_id"] == event["correlation"]["request_id"]


@pytest.mark.parametrize("code", ["database_error", "unexpected"])
def test_session_failure_contract(code: str) -> None:
    """Both 500 variants are private and declared in the session contract."""
    failure = (
        DatabaseError(DatabaseContext(connection_invalidated=False))
        if code == "database_error"
        else RuntimeError("private")
    )
    with (
        patch("app.hooks.upgrade_database"),
        patch("app.modules.identity.services.verify_session", side_effect=failure),
        TestClient(app, raise_server_exceptions=False) as client,
    ):
        response = client.get("/api/auth/session")
    assert response.status_code == 500
    assert response.json()["code"] == code
    assert "private" not in response.text
    assert response.headers["Cache-Control"] == "no-store"
    schema = app.openapi()
    error = schema["paths"]["/api/auth/session"]["get"]["responses"]["500"]
    ref = error["content"]["application/json"]["schema"]["$ref"]
    model = schema["components"]["schemas"][ref.split("/")[-1]]
    assert code in model["discriminator"]["mapping"]


def test_throttled_sign_in(monkeypatch: pytest.MonkeyPatch) -> None:
    """A throttled anonymous request exposes no credential or source information."""
    monkeypatch.setattr(settings, "auth_origin", "http://localhost:5173")
    monkeypatch.setattr(settings, "auth_rp_id", None)
    with (
        patch("app.hooks.upgrade_database"),
        TestClient(app) as client,
        patch(
            "app.modules.identity.services.limit_attempts", side_effect=AuthenticationRateLimited()
        ),
    ):
        response = client.post(
            "/api/auth/sign-in/options", headers={"Origin": "http://localhost:5173"}
        )
    assert response.status_code == 429
    assert response.json()["code"] == "authentication_rate_limited"
    assert response.headers["Cache-Control"] == "no-store"


def test_unconfigured_browser_identity(monkeypatch: pytest.MonkeyPatch) -> None:
    """Deployments without browser configuration remain closed."""
    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "auth_origin", None)
    monkeypatch.setattr(settings, "auth_rp_id", None)
    with patch("app.hooks.upgrade_database"), TestClient(app) as client:
        response = client.get("/api/auth/session")
    assert response.status_code == 503
    assert response.json()["code"] == "authentication_unavailable"
    assert response.headers["Cache-Control"] == "no-store"


@pytest.mark.parametrize("method", ["patch", "delete"])
def test_member_failure_variants(method: str) -> None:
    """Clients can discriminate actionable denials and transaction conflicts."""
    schema = app.openapi()
    responses = schema["paths"]["/api/workspaces/{workspace_id}/members/{member_id}"][method][
        "responses"
    ]
    for status, codes in {
        "403": {"request_origin_rejected", "permission_denied", "fresh_authentication_required"},
        "409": {"last_owner_required", "identity_conflict", "data_integrity"},
    }.items():
        ref = responses[status]["content"]["application/json"]["schema"]["$ref"]
        model = schema["components"]["schemas"][ref.split("/")[-1]]
        assert set(model["discriminator"]["mapping"]) == codes
