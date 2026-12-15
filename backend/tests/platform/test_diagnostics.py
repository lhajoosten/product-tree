"""Bounded diagnostic output and lifecycle isolation."""

import asyncio
import json
import logging
from unittest.mock import patch
from uuid import uuid4

import httpx
import pytest
from app.main import create_app
from app.modules.identity.public import Role
from app.modules.workspaces.events import record_workspace
from app.platform.observability.diagnostics import diagnostics
from app.platform.observability.recorder import current_recorder, record_authenticated_user
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError

logger = logging.getLogger("app.test")


def test_overlapping_diagnostics(capsys: pytest.CaptureFixture[str]) -> None:
    """One filtered handler serves overlapping owners and restores prior configuration."""
    server = logging.getLogger("uvicorn.error")
    before = server.handlers, server.propagate
    with diagnostics():
        with diagnostics():
            try:
                raise RuntimeError("private-marker")
            except RuntimeError:
                server.exception("private-marker %s", "secret")
            logging.getLogger("uvicorn.access").warning("private-marker")
        logger.warning("Rejected event operation")
    assert (server.handlers, server.propagate) == before
    output = capsys.readouterr()
    assert not output.out
    assert "private-marker" not in output.err
    assert "secret" not in output.err
    assert [json.loads(line)["diagnostic"] for line in output.err.splitlines()] == [
        "unclassified",
        "event.invalid_operation",
    ]


def test_correlated_failure(
    capsys: pytest.CaptureFixture[str], collector: dict[str, list[bytes]]
) -> None:
    """A chained driver error must expose neither its text nor its SQL parameters."""
    api = create_app()
    actor, workspace = uuid4(), uuid4()

    @api.get("/failure")
    async def fail() -> None:
        recorder = current_recorder()
        assert recorder
        recorder.set_operation("test.failure")
        record_authenticated_user(actor, "session")
        record_workspace(workspace, Role.OWNER)
        try:
            raise IntegrityError("secret-sql", {"value": "secret-parameter"}, ValueError("secret"))
        except IntegrityError as cause:
            raise RuntimeError("secret" * 10000) from cause

    with (
        patch("app.hooks.upgrade_database"),
        TestClient(api, raise_server_exceptions=False) as client,
    ):
        response = client.get("/failure")
        assert response.status_code == 500
        output = capsys.readouterr()
    event = json.loads(output.out)
    (line,) = [line for line in output.err.splitlines() if "request.unhandled" in line]
    assert len(line) < 2048
    diagnostic = json.loads(line)
    assert diagnostic["operation"] == "test.failure"
    assert diagnostic["actor_id"] == str(actor)
    assert diagnostic["workspace_id"] == str(workspace)
    for key in ("request_id", "trace_id", "span_id"):
        assert diagnostic[key] == event["correlation"][key]
    assert "secret" not in output.err + output.out + response.text


def test_concurrent_diagnostics(capsys: pytest.CaptureFixture[str]) -> None:
    """No actor or request context can leak across requests or after cancellation."""
    api = create_app()

    @api.get("/probe/{name}")
    async def probe(name: str) -> None:
        recorder = current_recorder()
        assert recorder
        recorder.set_operation("probe." + name)
        await asyncio.sleep(0)
        logger.warning("secret")
        if name == "cancel":
            raise asyncio.CancelledError

    async def run() -> None:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=api), base_url="http://test"
        ) as client:
            await asyncio.gather(client.get("/probe/one"), client.get("/probe/two"))
            with pytest.raises(asyncio.CancelledError):
                await client.get("/probe/cancel")
            logger.warning("secret")

    with diagnostics():
        asyncio.run(run())
    output = capsys.readouterr()
    events = {e["correlation"]["request_id"]: e for e in map(json.loads, output.out.splitlines())}
    assert len(events) == 3
    lines = list(map(json.loads, output.err.splitlines()))
    assert len(lines) == 4
    for line in lines[:-1]:
        assert line["operation"] == events[line["request_id"]]["operation"]["name"]
        assert "actor_id" not in line
    assert "request_id" not in lines[-1]
    assert "secret" not in output.err
