"""Readiness deadlines against a real, established PostgreSQL connection."""

import os
import subprocess
from concurrent.futures import ThreadPoolExecutor
from time import monotonic

import pytest
from app.main import app
from app.platform.config import settings
from app.platform.http.database import engine
from fastapi.testclient import TestClient
from sqlalchemy.pool import AsyncAdaptedQueuePool


@pytest.mark.integration
def test_paused_postgres(monkeypatch: pytest.MonkeyPatch) -> None:
    """Bound pre-ping and repeated checkouts, then recover in the same API lifespan."""
    container = os.environ["TEST_POSTGRES_CONTAINER"]
    budget = 0.4
    monkeypatch.setattr(settings, "database_readiness_timeout_seconds", budget)
    with TestClient(app) as client, ThreadPoolExecutor(max_workers=2) as workers:
        assert client.get("/api/ready").status_code == 200
        pool = engine.pool
        assert isinstance(pool, AsyncAdaptedQueuePool)
        assert pool.checkedin() > 0
        try:
            subprocess.run(["docker", "pause", container], check=True, timeout=10)
            for _ in range(3):
                started = monotonic()
                probe = workers.submit(client.get, "/api/ready")
                live = workers.submit(client.get, "/api/live")
                assert live.result(timeout=budget).status_code == 200
                response = probe.result(timeout=budget + 0.35)
                assert monotonic() - started < budget + 0.35
                assert response.status_code == 503
                assert response.json() == {"code": 503, "status": "unavailable"}
                assert pool.checkedout() == 0
        finally:
            # Release even if a future timed out, before joining the client threads.
            subprocess.run(["docker", "unpause", container], check=True, timeout=10)
        assert client.get("/api/ready").status_code == 200
        assert pool.checkedout() == 0
