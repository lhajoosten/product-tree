"""Outer HTTP lifecycle, including responses produced by FastAPI's error middleware."""

import asyncio
import logging
import sys
from dataclasses import dataclass, field
from datetime import UTC, datetime
from time import perf_counter
from typing import Annotated, override
from uuid import UUID, uuid7

from app.platform.config import settings
from app.platform.observability.recorder import (
    Contributions,
    EventRecorder,
    Registry,
    bind,
    current_recorder,
)
from app.platform.observability.schema import (
    HTTP,
    Correlation,
    Error,
    Event,
    Outcome,
    Service,
    Severity,
    WideEvent,
)
from app.platform.observability.telemetry import Telemetry
from fastapi import Depends, FastAPI, params
from opentelemetry.trace import Span, SpanKind, format_span_id, format_trace_id
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

logger = logging.getLogger(__name__)


async def _recorder() -> EventRecorder:
    recorder = current_recorder()
    if recorder is None:
        raise RuntimeError("Missing HTTP event middleware")
    return recorder


type Recorder = Annotated[EventRecorder, Depends(_recorder)]


def operation(name: str) -> params.Depends:
    """Name the operation before route dependencies can reject the request."""

    async def contribute(recorder: Recorder) -> None:
        recorder.set_operation(name)

    return Depends(contribute)


@dataclass(slots=True)
class RequestEvent:
    """Transport-owned fields that contributors cannot overwrite."""

    state: Contributions
    request_id: UUID = field(default_factory=uuid7)
    started: float = field(default_factory=perf_counter)
    status: int | None = None
    failed: bool = False
    cancelled: bool = False

    def classify(self) -> tuple[Outcome, Severity, Error | None]:
        """Classify unexpected failures even if streaming has already begun."""
        error = self.state.error
        if self.cancelled:
            return "cancelled", "info", error
        if self.failed or self.status is None:
            return (
                "failure",
                "error",
                error or Error(category="internal", code="unexpected", handled=False),
            )
        if self.status >= 500:
            level: Severity = "warning" if self.state.database else "error"
            return (
                "failure",
                level,
                error or Error(category="http", code="server_error", handled=True),
            )
        if self.status >= 400:
            category = "validation" if self.status == 422 else "http"
            return (
                "rejected",
                "info",
                error or Error(category=category, code="request_rejected", handled=True),
            )
        return "success", "info", error

    def snapshot(self, scope: Scope, span: Span | None) -> WideEvent:
        """Snapshot trusted fields only. An unmatched URL never becomes a route."""
        outcome, severity, error = self.classify()
        # Included APIRouters expose a local path on scope["route"]. FastAPI
        # keeps the template with its include prefix on the effective route.
        effective = scope.get("fastapi", {}).get("effective_route_context")
        route = getattr(effective or scope.get("route"), "path", None)
        context = span.get_span_context() if span else None
        return WideEvent(
            event=Event(
                timestamp=datetime.now(UTC),
                duration_ms=(perf_counter() - self.started) * 1000,
                outcome=outcome,
                severity=severity,
            ),
            correlation=Correlation(
                request_id=self.request_id,
                trace_id=format_trace_id(context.trace_id) if context else None,
                span_id=format_span_id(context.span_id) if context else None,
            ),
            service=Service(
                name=settings.service_name[:256],
                version=settings.app_version[:256],
                environment=settings.environment,
                revision=settings.service_revision[:256] if settings.service_revision else None,
            ),
            http=HTTP(
                method=scope["method"][:32],
                route=route[:256] if route else None,
                status_code=self.status,
                protocol_version=scope.get("http_version"),
            ),
            operation=self.state.operation,
            initiator=self.state.principal,
            actor=self.state.principal,
            user=self.state.user,
            database=self.state.database,
            error=error,
            domain=self.state.domain or None,
            dependencies=self.state.dependencies or None,
        )

    def emit(self, scope: Scope, telemetry: Telemetry | None, span: Span | None) -> None:
        """Write one complete JSON line without disrupting the original outcome."""
        try:
            event = self.snapshot(scope, span)
            line = event.model_dump_json(by_alias=True, exclude_none=True)
            try:
                sys.stdout.write(line + "\n")
                sys.stdout.flush()
            except OSError, ValueError:
                logger.error("Could not write HTTP event to stdout")
            if telemetry and span:
                telemetry.record(span, event, line)
        except Exception:
            # Serialization and SDK failures must not change the HTTP result.
            logger.error("Could not emit HTTP event")


class WideEventMiddleware:
    """Observe the ASGI response without consuming or buffering its payload."""

    def __init__(self, app: ASGIApp, registry: Registry) -> None:
        """Use the registry assembled by the application."""
        self.app = app
        self.registry = registry

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """Emit only for HTTP and preserve response and exception propagation."""
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        telemetry = scope.get("state", {}).get("telemetry")
        if not isinstance(telemetry, Telemetry):
            await self._observe(scope, receive, send, None, None)
            return
        # Accept only W3C parent identifiers. Never copy baggage or vendor state.
        parent = Headers(scope=scope).get("traceparent", "")
        context = TraceContextTextMapPropagator().extract({"traceparent": parent})
        with telemetry.tracer.start_as_current_span(
            "HTTP",
            context=context,
            kind=SpanKind.SERVER,
            record_exception=False,
            set_status_on_exception=False,
        ) as span:
            await self._observe(scope, receive, send, telemetry, span)

    async def _observe(
        self,
        scope: Scope,
        receive: Receive,
        send: Send,
        telemetry: Telemetry | None,
        span: Span | None,
    ) -> None:
        event = RequestEvent(Contributions(self.registry))
        scope.setdefault("state", {})["request_id"] = event.request_id

        async def send_response(message: Message) -> None:
            if message["type"] == "http.response.start":
                event.status = message["status"]
                MutableHeaders(scope=message)["X-Request-ID"] = str(event.request_id)
            await send(message)

        try:
            with bind(event.state):
                await self.app(scope, receive, send_response)
        except asyncio.CancelledError:
            event.cancelled = True
            raise
        except Exception:
            event.failed = True
            raise
        finally:
            event.emit(scope, telemetry, span)


class ObservedAPI(FastAPI):
    """Wrap even server-generated 500 responses while retaining FastAPI's public API."""

    event_registry = Registry()

    @override
    def build_middleware_stack(self) -> ASGIApp:
        """User middleware runs inside the server error handler and misses its response."""
        return WideEventMiddleware(super().build_middleware_stack(), self.event_registry)
