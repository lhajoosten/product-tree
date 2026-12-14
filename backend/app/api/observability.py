"""Outer HTTP lifecycle, including responses produced by FastAPI's error middleware."""

import asyncio
import logging
import sys
from dataclasses import dataclass, field
from datetime import UTC, datetime
from time import perf_counter
from typing import Annotated, override
from uuid import UUID, uuid7

from app.core.config import settings
from app.core.observability.recorder import (
    Contributions,
    EventRecorder,
    Registry,
    bind,
    current_recorder,
)
from app.core.observability.schema import (
    HTTP,
    Correlation,
    Error,
    Event,
    Outcome,
    Service,
    Severity,
    WideEvent,
)
from fastapi import Depends, FastAPI
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

logger = logging.getLogger(__name__)


async def _recorder() -> EventRecorder:
    recorder = current_recorder()
    if recorder is None:
        raise RuntimeError("Missing HTTP event middleware")
    return recorder


type Recorder = Annotated[EventRecorder, Depends(_recorder)]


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

    def serialize(self, scope: Scope) -> str:
        """Snapshot trusted fields only. An unmatched URL never becomes a route."""
        outcome, severity, error = self.classify()
        # Included APIRouters expose a local path on scope["route"]. FastAPI
        # keeps the template with its include prefix on the effective route.
        effective = scope.get("fastapi", {}).get("effective_route_context")
        route = getattr(effective or scope.get("route"), "path", None)
        snapshot = WideEvent(
            event=Event(
                timestamp=datetime.now(UTC),
                duration_ms=(perf_counter() - self.started) * 1000,
                outcome=outcome,
                severity=severity,
            ),
            correlation=Correlation(request_id=self.request_id),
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
            database=self.state.database,
            error=error,
            domain=self.state.domain or None,
            dependencies=self.state.dependencies or None,
        )
        return snapshot.model_dump_json(by_alias=True, exclude_none=True)

    def emit(self, scope: Scope) -> None:
        """Write one complete JSON line without disrupting the original outcome."""
        try:
            sys.stdout.write(self.serialize(scope) + "\n")
            sys.stdout.flush()
        except Exception:
            # Final serialization and output are best effort, including broken pipes.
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
            event.emit(scope)


class ObservedAPI(FastAPI):
    """Wrap even server-generated 500 responses while retaining FastAPI's public API."""

    event_registry = Registry()

    @override
    def build_middleware_stack(self) -> ASGIApp:
        """User middleware runs inside the server error handler and misses its response."""
        return WideEventMiddleware(super().build_middleware_stack(), self.event_registry)
