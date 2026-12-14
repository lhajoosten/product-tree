"""Health checks for the backend."""

from app.main import app
from fastapi.testclient import TestClient

client = TestClient(app)


def test_health():
    """Test the health endpoint."""
    response = client.get("/api/")
    assert response.status_code == 200
    assert response.json() == {"code": 200, "status": "ok"}


def test_ready():
    """Test the readiness endpoint."""
    response = client.get("/api/ready")
    assert response.status_code == 200
    assert response.json() == {"code": 200, "status": "ok"}


def test_live():
    """Test the liveness endpoint."""
    response = client.get("/api/live")
    assert response.status_code == 200
    assert response.json() == {"code": 200, "status": "ok"}
