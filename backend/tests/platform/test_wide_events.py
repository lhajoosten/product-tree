"""Verify the HTTP event contract at the application boundary."""

import asyncio
import json
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from app.main import app
from app.platform.config import settings
from app.platform.database import (
    DatabaseContext,
    DataIntegrityError,
    database_engine,
    session_factory,
)
from app.platform.http.application import Application
from app.platform.http.database import Database, get_database
from app.platform.http.errors import ExceptionRegistry, database_bindings
from app.platform.http.observability import Recorder, RequestEvent, WideEventMiddleware
from app.platform.observability.recorder import (
    Contributions,
    EventRecorder,
    Registry,
    bind,
    current_recorder,
)
from app.platform.observability.schema import EventContext
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine
from starlette.types import Receive, Scope, Send


def test_request_correlation(capsys: pytest.CaptureFixture[str]) -> None:
    """Only the matched template and server-generated correlation ID are trusted."""
    with patch("app.hooks.upgrade_database"), TestClient(app) as client:
        response = client.get(
            "/api/live?secret=private-marker",
            headers={"Authorization": "private-marker", "X-Request-ID": "private-marker"},
        )
    output = capsys.readouterr().out
    assert "private-marker" not in output
    event = json.loads(output)
    assert event["correlation"]["request_id"] == response.headers["X-Request-ID"]
    assert event["operation"]["name"] == "health.liveness"
    assert event["http"]["route"] == "/api/live"
    assert event["event"]["outcome"] == "success"
    assert "database" not in event


def test_unmatched_route(capsys: pytest.CaptureFixture[str]) -> None:
    """An untrusted path is never substituted for a missing route."""
    response = TestClient(app).get("/private-marker")
    output = capsys.readouterr().out
    assert "private-marker" not in output
    assert response.status_code == 404
    assert "route" not in json.loads(output)["http"]


class Item(EventContext):
    """Test-only extension owned by the item feature."""

    id: int
    attempts: int = 0
    failed: bool = False
    finished: bool = False


def test_overlapping_operations(capsys: pytest.CaptureFixture[str]) -> None:
    """Each operation retains its context on success, rejection and unexpected failure."""
    api = Application(
        failures=ExceptionRegistry(*database_bindings), events=Registry(("domain.item", Item))
    )
    barrier = asyncio.Barrier(3)

    @api.post("/items/{item_id}")
    async def update(item_id: int, recorder: Recorder) -> int:
        recorder.set_operation("item.update")
        assert recorder is current_recorder()
        with recorder.scope(Item(id=item_id)) as item:
            try:
                await barrier.wait()
                with recorder.scope(Item) as inner:
                    inner["attempts"] = 1
                item["unknown"] = "private-marker"
                if item_id == 2:
                    raise DataIntegrityError(DatabaseContext(connection_invalidated=False))
                if item_id == 3:
                    raise RuntimeError("private-marker")
            except DataIntegrityError, RuntimeError:
                item["failed"] = True
                raise
            finally:
                item.set(finished=True)
        return item_id

    async def run() -> list[httpx.Response]:
        transport = httpx.ASGITransport(app=api, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await asyncio.wait_for(
                asyncio.gather(
                    *(
                        client.post(f"/items/{i}", json={"password": "private-marker"})
                        for i in (1, 2, 3)
                    )
                ),
                timeout=5,
            )

    responses = asyncio.run(run())
    assert [r.status_code for r in responses] == [200, 409, 500]
    output = capsys.readouterr().out
    assert "private-marker" not in output
    lines = output.splitlines()
    assert len(lines) == 3
    events = {e["correlation"]["request_id"]: e for e in map(json.loads, lines)}
    assert len(events) == 3
    for i, response in enumerate(responses, 1):
        event = events[response.headers["X-Request-ID"]]
        assert event["http"]["route"] == "/items/{item_id}"
        assert event["http"]["status_code"] == response.status_code
        assert event["event"]["outcome"] == ["success", "rejected", "failure"][i - 1]
        assert event["domain"]["item"] == {
            "id": i,
            "attempts": 1,
            "failed": i != 1,
            "finished": True,
        }
    assert events[responses[1].headers["X-Request-ID"]]["error"]["code"] == "data_integrity"
    assert events[responses[2].headers["X-Request-ID"]]["error"]["handled"] is False


def test_cancellation_restores_binding(capsys: pytest.CaptureFixture[str]) -> None:
    """A cancelled inner request closes its context and restores its caller."""
    retained: list[EventRecorder] = []

    async def interrupted(scope: Scope, receive: Receive, send: Send) -> None:
        recorder = current_recorder()
        assert recorder is not None
        retained.append(recorder)
        recorder.add_context(Item(id=42))
        raise asyncio.CancelledError

    middleware = WideEventMiddleware(interrupted, Registry(("domain.item", Item)))
    outer = Contributions(Registry())

    async def run() -> None:
        with bind(outer):
            with pytest.raises(asyncio.CancelledError):
                await middleware({"type": "http", "method": "POST"}, AsyncMock(), AsyncMock())
            assert current_recorder() is outer.recorder
        assert current_recorder() is None

    asyncio.run(run())
    retained[0].add_context(Item(id=99))
    event = json.loads(capsys.readouterr().out)
    assert event["event"]["outcome"] == "cancelled"
    assert event["domain"]["item"]["id"] == 42
    assert "status_code" not in event["http"]


def test_output_failure_preserves_exception() -> None:
    """Output failure cannot hide an unexpected exception or change a success."""
    api = Application(failures=ExceptionRegistry())

    @api.get("/failure")
    async def fail() -> None:
        raise RuntimeError("original")

    with patch.object(RequestEvent, "snapshot", side_effect=OSError):
        client = TestClient(api)
        assert client.get("/openapi.json").status_code == 200
        with pytest.raises(RuntimeError, match="original"):
            client.get("/failure")


def test_registration_and_writer_guards() -> None:
    """A feature cannot claim core fields, duplicate ownership or write after closure."""
    with pytest.raises(ValueError, match="Invalid"):
        Registry(("correlation.request_id", Item))
    with pytest.raises(ValueError, match="Duplicate"):
        Registry(("domain.item", Item), ("domain.item", Item))
    state = Contributions(Registry(("domain.item", Item)))
    recorder = state.recorder
    with bind(state):
        recorder.set_operation("item.update")
        recorder.set_operation("item.delete")
        with recorder.scope(Item, id=1) as writer:
            writer["id"] = "invalid"
            writer["request_id"] = "invalid"
        writer["id"] = 2
    recorder.add_context(Item(id=3))
    assert state.domain == {"item": {"id": 1, "attempts": 0, "failed": False, "finished": False}}
    assert state.operation is not None
    assert state.operation.name == "item.update"


def test_interleaved_readiness_and_liveness(
    capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """A timed out probe contributes only to its own request."""
    started = asyncio.Event()
    connection = AsyncMock(spec=AsyncConnection)

    async def stalled(_: object) -> None:
        started.set()
        await asyncio.sleep(5)

    connection.execute.side_effect = stalled
    monkeypatch.setattr(settings, "database_readiness_timeout_seconds", 0.1)
    monkeypatch.setattr(settings, "service_revision", "test-build")

    async def run() -> None:
        async with (
            database_engine(settings) as engine,
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test"
            ) as client,
        ):
            database = Database(engine, session_factory(engine))
            monkeypatch.setitem(app.dependency_overrides, get_database, lambda: database)
            probe = asyncio.create_task(client.get("/api/ready"))
            await asyncio.wait_for(started.wait(), timeout=2)
            live = await client.get("/api/live")
            ready = await probe
            assert live.status_code == 200
            assert ready.status_code == 503
            assert ready.headers["x-request-id"] != live.headers["x-request-id"]

    with patch.object(AsyncEngine, "connect") as connect:
        connect.return_value.__aenter__.return_value = connection
        asyncio.run(run())
    live, ready = map(json.loads, capsys.readouterr().out.splitlines())
    assert "database" not in live
    assert "error" not in live
    assert ready["schema"] == {"name": "product-tree.wide-event", "version": 1}
    assert ready["service"]["revision"] == "test-build"
    assert ready["error"]["code"] == "database_readiness_timeout"
    assert ready["event"]["outcome"] == "failure"
    assert ready["database"]["readiness"]["available"] is False
    assert 0 < ready["database"]["readiness"]["duration_ms"] <= ready["event"]["duration_ms"]
