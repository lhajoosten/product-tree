"""Exercise the application lifespan and the real OTLP/HTTP wire format."""

import asyncio
import json
from contextlib import ExitStack
from unittest.mock import patch
from uuid import uuid4

import pytest
from app.main import app
from app.platform.config import Settings, settings
from app.platform.database import DatabaseContext, DatabaseError
from app.platform.observability.agents import AgentTracer
from app.platform.observability.telemetry import Telemetry
from fastapi.testclient import TestClient
from langchain.agents import create_agent
from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage
from langsmith import tracing_context
from opentelemetry import trace
from opentelemetry.proto.collector.logs.v1.logs_service_pb2 import ExportLogsServiceRequest
from opentelemetry.proto.collector.metrics.v1.metrics_service_pb2 import ExportMetricsServiceRequest
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import ExportTraceServiceRequest
from opentelemetry.proto.logs.v1.logs_pb2 import LogRecord
from opentelemetry.proto.trace.v1.trace_pb2 import Span, Status
from pydantic import HttpUrl, ValidationError


def test_export(collector: dict[str, list[bytes]], capsys: pytest.CaptureFixture[str]) -> None:
    """One event and span per request, bounded metric dimensions, no raw input."""
    parent = "0123456789abcdef0123456789abcdef"
    with patch("app.hooks.upgrade_database"), TestClient(app) as client:
        response = client.get(
            "/api/live?secret=private-marker",
            headers={
                "traceparent": f"00-{parent}-0123456789abcdef-01",
                "tracestate": "s=private-marker",
                "authorization": "private-marker",
            },
        )
        assert client.get("/private-marker").status_code == 404
    lines = capsys.readouterr().out.splitlines()
    assert len(lines) == 2
    assert b"private-marker" not in b"".join(
        data for batches in collector.values() for data in batches
    )
    logs = _logs(collector)
    assert [record.body.string_value for record in logs] == lines
    spans = _spans(collector)
    assert len(spans) == 2
    assert spans[0].trace_id.hex() == parent
    assert spans[0].parent_span_id.hex() == "0123456789abcdef"
    assert spans[0].name == "GET /api/live"
    for line, record, span in zip(lines, logs, spans, strict=True):
        ids = json.loads(line)["correlation"]
        assert ids["trace_id"] == span.trace_id.hex() == record.trace_id.hex()
        assert ids["span_id"] == span.span_id.hex() == record.span_id.hex()
    request_id = response.headers["X-Request-ID"]
    assert request_id == json.loads(lines[0])["correlation"]["request_id"]
    _check_metrics(collector, request_id)


def _logs(collector: dict[str, list[bytes]]) -> list[LogRecord]:
    return [
        record
        for data in collector["/v1/logs"]
        for resource in ExportLogsServiceRequest.FromString(data).resource_logs
        for scope in resource.scope_logs
        for record in scope.log_records
    ]


def _spans(collector: dict[str, list[bytes]]) -> list[Span]:
    return [
        span
        for data in collector["/v1/traces"]
        for resource in ExportTraceServiceRequest.FromString(data).resource_spans
        for scope in resource.scope_spans
        for span in scope.spans
    ]


def _check_metrics(collector: dict[str, list[bytes]], request_id: str) -> None:
    metrics = ExportMetricsServiceRequest.FromString(collector["/v1/metrics"][-1])
    assert request_id not in str(metrics)
    histogram = next(
        m
        for r in metrics.resource_metrics
        for scope in r.scope_metrics
        for m in scope.metrics
        if m.name == "http.server.request.duration"
    )
    points = histogram.histogram.data_points
    assert sum(p.count for p in points) == 2
    assert {a.value.bool_value for p in points for a in p.attributes if a.key == "http.probe"} == {
        True,
        False,
    }


def test_collector_unavailable(monkeypatch: pytest.MonkeyPatch) -> None:
    """An unavailable receiver cannot change the response or gate startup."""
    monkeypatch.setattr(settings, "telemetry_endpoint", HttpUrl("http://127.0.0.1:1"))
    with patch("app.hooks.upgrade_database"), TestClient(app) as client:
        assert client.get("/api/live").json() == {"code": 200, "status": "ok"}


@pytest.mark.parametrize(
    "failure",
    [DatabaseError(DatabaseContext(connection_invalidated=True)), RuntimeError("private-marker")],
)
def test_failure_classification(collector: dict[str, list[bytes]], failure: Exception) -> None:
    """Keep 500 classifications without automatically recording exception messages or stacks."""
    with (
        patch("app.hooks.upgrade_database"),
        patch("app.platform.http.health.is_database_ready", side_effect=failure),
        TestClient(app, raise_server_exceptions=False) as client,
    ):
        response = client.get("/api/ready")
    assert response.status_code == 500
    (span,) = _spans(collector)
    (record,) = _logs(collector)
    assert span.status.code == Status.STATUS_CODE_ERROR
    assert not span.events
    code = response.json()["code"]
    assert json.loads(record.body.string_value)["error"]["code"] == code
    assert any(a.key == "error.type" and a.value.string_value == code for a in span.attributes)
    assert "private-marker" not in str(collector)


def test_disabled(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    """Offline export and normal disabled requests must not initialize providers."""
    monkeypatch.setattr(settings, "telemetry_endpoint", None)
    with (
        patch("app.platform.observability.telemetry.Telemetry") as pipeline,
        patch("app.hooks.upgrade_database"),
        TestClient(app) as client,
    ):
        assert client.get("/openapi.json").status_code == 200
        pipeline.assert_not_called()
    assert set(json.loads(capsys.readouterr().out)["correlation"]) == {"request_id"}


def test_broken_stdout(collector: dict[str, list[bytes]]) -> None:
    """A closed log pipe must not prevent OTLP export."""
    with (
        patch("app.hooks.upgrade_database"),
        TestClient(app) as client,
        patch("app.platform.http.observability.sys.stdout.write", side_effect=BrokenPipeError),
    ):
        assert client.get("/api/live").status_code == 200
    assert len(_logs(collector)) == 1
    assert _spans(collector)[0].name == "GET /api/live"


def test_endpoint_is_local_and_requires_telemetry() -> None:
    """Only allow explicit local dual export."""
    with pytest.raises(ValidationError, match="TELEMETRY_ENDPOINT"):
        Settings(telemetry_endpoint=None, openlit_endpoint="http://localhost:5318")
    for address in ("http://external.example", "http://secret@localhost", "http://localhost/data"):
        with pytest.raises(ValidationError, match="OPENLIT_ENDPOINT"):
            Settings(telemetry_endpoint="http://grafana:4318", openlit_endpoint=address)


def test_graph_trace(
    collector: dict[str, list[bytes]], openlit_collector: dict[str, list[bytes]]
) -> None:
    """The graph inherits the request trace. Only AI metadata reaches the second exporter."""
    model = FakeMessagesListChatModel(
        responses=[
            AIMessage(
                content="private-output",
                usage_metadata={"input_tokens": 3, "output_tokens": 5, "total_tokens": 8},
            )
        ]
    )
    workflow = create_agent(model=model)
    provider = trace.get_tracer_provider()
    assert settings.telemetry_endpoint
    with ExitStack() as stack, tracing_context(enabled=False):
        pipeline = Telemetry(settings, str(settings.telemetry_endpoint).rstrip("/"), stack)
        with pipeline.tracer.start_as_current_span("request"):
            callback = AgentTracer(pipeline, lmstudio_model="test-model")
            asyncio.run(
                workflow.ainvoke({"messages": ["private-input"]}, config={"callbacks": [callback]})
            )
            run_id = uuid4()
            callback.on_tool_start({}, "private-tool", run_id=run_id)
            callback.on_tool_error(ValueError("private-error"), run_id=run_id)
    assert provider is trace.get_tracer_provider()
    assert set(openlit_collector) == {"/v1/traces"}
    assert b"private-" not in b"".join(collector["/v1/traces"] + openlit_collector["/v1/traces"])
    openlit, grafana = _spans(openlit_collector), _spans(collector)
    chat = next(s for s in openlit if s.name == "chat")
    parents = {s.span_id: s for s in grafana}
    step = parents[chat.parent_span_id]
    graph = parents[step.parent_span_id]
    assert parents[graph.parent_span_id].name == "request"
    attributes = {a.key: a.value.string_value for a in chat.attributes}
    assert attributes["gen_ai.provider.name"] == "lmstudio"
    assert attributes["gen_ai.request.model"] == "test-model"
    usage = {a.key: a.value.int_value for a in chat.attributes}
    assert usage["gen_ai.usage.input_tokens"] == 3
    assert usage["gen_ai.usage.output_tokens"] == 5
    assert sorted(s.name for s in openlit) == [
        "chat",
        "execute_tool",
        "invoke_workflow",
        "invoke_workflow",
    ]
    assert len({s.trace_id for s in grafana + openlit}) == 1
    assert {s.span_id for s in openlit} == {s.span_id for s in grafana if s.name != "request"}
    assert len(grafana) == len(openlit) + 1
    assert (
        next(s for s in openlit if s.name == "execute_tool").status.code == Status.STATUS_CODE_ERROR
    )
