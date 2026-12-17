"""Opt-in, process-local OpenTelemetry pipeline for the development collector."""

import asyncio
import logging
from collections.abc import AsyncGenerator
from contextlib import ExitStack, asynccontextmanager

from app.platform.config import Settings
from app.platform.observability.schema import WideEvent
from opentelemetry.exporter.otlp.proto.http.log_exporter import OTLPLogExporter
from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.logs import LoggerProvider
from opentelemetry.sdk.logs.export import BatchLogRecordProcessor
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import ReadableSpan, TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.trace import Span, StatusCode

logger = logging.getLogger(__name__)
_SCOPE = "product_tree.http"
_AGENTS = "product_tree.agents"
_TIMEOUT = 1
_METHODS = {"GET", "HEAD", "POST", "PUT", "DELETE", "CONNECT", "OPTIONS", "TRACE", "PATCH"}


class _AgentSpans(BatchSpanProcessor):
    def on_end(self, span: ReadableSpan) -> None:
        """Only forward the dedicated metadata-only agent scope to OpenLIT."""
        if span.instrumentation_scope and span.instrumentation_scope.name == _AGENTS:
            super().on_end(span)


class Telemetry:
    """Own app-scoped providers without replacing global SDK state."""

    buckets = (
        0.005,
        0.01,
        0.025,
        0.05,
        0.075,
        0.1,
        0.25,
        0.5,
        0.75,
        1,
        2.5,
        5,
        7.5,
        10,
    )

    def __init__(self, config: Settings, endpoint: str, stack: ExitStack) -> None:
        """Queue signals off the request path and bound each HTTP export."""
        resource = Resource(
            {
                "service.name": config.service_name,
                "service.version": config.app_version,
                "deployment.environment.name": config.environment,
            }
        )
        traces = TracerProvider(resource=resource, shutdown_on_exit=False)
        stack.callback(traces.shutdown)
        traces.add_span_processor(
            BatchSpanProcessor(
                OTLPSpanExporter(endpoint=endpoint + "/v1/traces", timeout=_TIMEOUT),
                schedule_delay_millis=1000,
            )
        )
        if config.openlit_endpoint:
            origin = str(config.openlit_endpoint).rstrip("/")
            traces.add_span_processor(
                _AgentSpans(
                    OTLPSpanExporter(endpoint=origin + "/v1/traces", timeout=_TIMEOUT),
                    schedule_delay_millis=1000,
                )
            )
        self.agent_tracer = traces.get_tracer(_AGENTS)
        self.tracer = traces.get_tracer(_SCOPE)

        logs = LoggerProvider(resource=resource, shutdown_on_exit=False)
        stack.callback(logs.shutdown)
        logs.add_log_record_processor(
            BatchLogRecordProcessor(
                OTLPLogExporter(endpoint=endpoint + "/v1/logs", timeout=_TIMEOUT),
                schedule_delay_millis=1000,
            )
        )
        self.logs = logs.get_logger(_SCOPE)

        reader = PeriodicExportingMetricReader(
            OTLPMetricExporter(endpoint=endpoint + "/v1/metrics", timeout=_TIMEOUT),
            export_interval_millis=5000,
        )
        metrics = MeterProvider(resource=resource, metric_readers=[reader], shutdown_on_exit=False)
        stack.callback(metrics.shutdown, timeout_millis=2000)
        self.database_meter = metrics.get_meter("product_tree.database")
        self.duration = metrics.get_meter(_SCOPE).create_histogram(
            "http.server.request.duration",
            unit="s",
            explicit_bucket_boundaries_advisory=self.buckets,
        )

    def record(self, span: Span, event: WideEvent, line: str) -> None:
        """Use only bounded dimensions for the histogram. Its count measures throughput."""
        http = event.http
        method = http.method if http.method in _METHODS else "_OTHER"
        route = http.route or "unmatched"
        attributes: dict[str, str | int | bool] = {
            "http.request.method": method,
            "http.route": route,
            "http.response.status_code": http.status_code or 0,
            "http.probe": route in {"/api/live", "/api/ready"},
            "request.outcome": event.event.outcome,
        }
        span.update_name(f"{method} {route}")
        span.set_attributes(attributes)
        span.set_attribute("request.id", str(event.correlation.request_id))
        if event.error:
            span.set_attribute("error.type", event.error.code)
        if event.event.outcome == "failure":
            span.set_status(StatusCode.ERROR)
        self.duration.record(event.event.duration_ms / 1000, attributes)
        self.logs.emit(body=line, severity_text=event.event.severity.upper())


@asynccontextmanager
async def telemetry_lifespan(config: Settings) -> AsyncGenerator[Telemetry | None]:
    """Start workers only when enabled and drain them outside the event loop."""
    if config.telemetry_endpoint is None:
        yield None
        return
    stack = ExitStack()
    try:
        yield Telemetry(config, str(config.telemetry_endpoint).rstrip("/"), stack)
    finally:
        try:
            async with asyncio.timeout(4):
                await asyncio.to_thread(stack.close)
        except Exception:
            # Telemetry shutdown must not mask application or database failures.
            logger.warning("Could not finish HTTP telemetry shutdown")
