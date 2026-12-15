"""Verify acquisition, execution and failed requests with real PostgreSQL and OTLP."""

import asyncio
from unittest.mock import patch

import pytest
from app.hooks import lifespan
from app.main import app
from app.platform.config import Settings, settings
from app.platform.database import create_database_engine, transaction
from app.platform.http.errors import ExceptionRegistry, database_bindings
from app.platform.http.observability import ObservedAPI
from app.platform.observability.database import Measurement
from app.platform.observability.schema import Correlation
from fastapi.testclient import TestClient
from opentelemetry.proto.collector.logs.v1.logs_service_pb2 import ExportLogsServiceRequest
from opentelemetry.proto.collector.metrics.v1.metrics_service_pb2 import ExportMetricsServiceRequest
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import ExportTraceServiceRequest
from opentelemetry.proto.trace.v1.trace_pb2 import Span, Status
from pydantic import BaseModel, HttpUrl
from sqlalchemy import text
from sqlalchemy.exc import TimeoutError as PoolTimeout
from sqlalchemy.ext.asyncio import AsyncSession


def _spans(batches: list[bytes]) -> list[Span]:
    return [
        span
        for data in batches
        for resource in ExportTraceServiceRequest.FromString(data).resource_spans
        for scope in resource.scope_spans
        for span in scope.spans
    ]


class RequestLog(BaseModel):
    """Read the correlation fields from the exported event body."""

    correlation: Correlation


def _events(batches: list[bytes]) -> list[RequestLog]:
    return [
        RequestLog.model_validate_json(record.body.string_value)
        for data in batches
        for resource in ExportLogsServiceRequest.FromString(data).resource_logs
        for scope in resource.scope_logs
        for record in scope.log_records
    ]


@pytest.mark.integration
def test_database_telemetry(collector: dict[str, list[bytes]]) -> None:
    """A timeout and constraint failure retain their parents, privacy and recovery."""
    database = create_database_engine(
        Settings(database_pool_size=1, database_max_overflow=0, database_pool_timeout_seconds=0.05)
    )
    api = ObservedAPI(lifespan=lifespan)
    ExceptionRegistry(*database_bindings).install(api)

    @api.get("/contention")
    async def contention() -> None:
        async with database.connect():
            with pytest.raises(PoolTimeout):
                await database.connect()
        async with database.connect() as connection:
            assert await connection.scalar(text("SELECT 1")) == 1

    @api.get("/conflict")
    async def conflict() -> None:
        async with AsyncSession(database) as session, transaction(session):
            await session.execute(text("CREATE TEMP TABLE private_marker (id text UNIQUE)"))
            await session.execute(
                text("INSERT INTO private_marker VALUES (:v), (:v)"), {"v": "secret-value"}
            )

    # A previous application lifespan has already replaced the original pool.
    asyncio.run(database.dispose())
    with (
        patch("app.platform.database.create_database_engine", return_value=database),
        patch("app.hooks.upgrade_database"),
        TestClient(api) as client,
    ):
        ok = client.get("/contention")
        failed = client.get("/conflict")
    assert ok.status_code == 200
    assert failed.status_code == 409
    assert failed.json()["code"] == "data_integrity"
    _check_privacy(collector)
    _check_requests(collector, ok.headers["X-Request-ID"], failed.headers["X-Request-ID"])
    _check_metrics(collector["/v1/metrics"][-1])


def _check_privacy(collector: dict[str, list[bytes]]) -> None:
    payload = b"".join(data for batches in collector.values() for data in batches)
    assert b"private_marker" not in payload
    assert b"secret-value" not in payload


def _check_requests(collector: dict[str, list[bytes]], success_id: str, failure_id: str) -> None:
    spans = _spans(collector["/v1/traces"])
    events = _events(collector["/v1/logs"])
    assert len(events) == 2
    for request_id, event in zip((success_id, failure_id), events, strict=True):
        ids = event.correlation
        assert str(ids.request_id) == request_id
        children = [
            s
            for s in spans
            if s.parent_span_id.hex() == ids.span_id and s.trace_id.hex() == ids.trace_id
        ]
        assert {s.name for s in children} == {"postgresql.query", "postgresql.acquire"}
        errors = [s for s in children if s.status.code == Status.STATUS_CODE_ERROR]
        assert [s.name for s in errors] == [
            "postgresql.acquire" if request_id == success_id else "postgresql.query"
        ]


def _check_metrics(data: bytes) -> None:
    batch = ExportMetricsServiceRequest.FromString(data)
    metrics = {
        m.name: m
        for r in batch.resource_metrics
        for scope in r.scope_metrics
        for m in scope.metrics
    }
    assert "db.pool.used" in metrics
    assert metrics["db.pool.capacity"].gauge.data_points[0].as_int == 1
    acquisition = metrics["db.pool.acquire.duration"].histogram.data_points
    (timeout,) = [
        p for p in acquisition if any(a.value.string_value == "timeout" for a in p.attributes)
    ]
    assert timeout.count == 1
    assert timeout.sum >= 0.045
    assert sum(p.count for p in metrics["db.query.duration"].histogram.data_points) == 3


@pytest.mark.integration
@pytest.mark.parametrize("endpoint", [None, HttpUrl("http://127.0.0.1:1")])
def test_database_without_receiver(
    endpoint: HttpUrl | None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A real readiness query works with disabled or unreachable telemetry."""
    monkeypatch.setattr(settings, "telemetry_endpoint", endpoint)
    with (
        patch.object(Measurement, "start", wraps=Measurement.start) as start,
        TestClient(app) as client,
    ):
        assert client.get("/api/ready").status_code == 200
        assert start.call_count == (0 if endpoint is None else 2)
