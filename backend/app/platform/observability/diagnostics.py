"""Bounded JSON diagnostics for the backend process."""

import json
import logging
import sys
from collections.abc import Generator
from contextlib import contextmanager
from datetime import UTC, datetime
from threading import RLock
from typing import override

from app.platform.config import settings
from app.platform.observability.recorder import diagnostic_context
from opentelemetry.trace import format_span_id, format_trace_id, get_current_span

# Emit only known templates. Never interpolate arguments or serialize exceptions.
_MESSAGES = {
    "Could not start database measurement": "database.measurement_start_failed",
    "Could not finish database measurement": "database.measurement_finish_failed",
    "Could not finish HTTP telemetry shutdown": "telemetry.shutdown_failed",
    "Rejected event context update": "event.invalid_context",
    "Rejected event operation": "event.invalid_operation",
    "Could not write HTTP event to stdout": "event.write_failed",
    "Could not emit HTTP event": "event.emit_failed",
    "Unhandled request failure": "request.unhandled",
    "Started server process [%d]": "server.starting",
    "Finished server process [%d]": "server.exited",
    "Waiting for application startup.": "server.waiting_startup",
    "Waiting for application shutdown.": "server.waiting_shutdown",
    "Shutting down": "server.stopping",
    "Application startup failed. Exiting.": "server.startup_failed",
    "Application shutdown failed. Exiting.": "server.shutdown_failed",
    "Application startup complete.": "server.started",
    "Application shutdown complete.": "server.stopped",
}
_SOURCES = ("app", "uvicorn", "sqlalchemy", "opentelemetry", "psycopg")
# HTTP client debug records may contain authorization headers or request bodies.
_SILENCED = ("uvicorn.access", "httpx", "httpcore")


class DiagnosticHandler(logging.Handler):
    """Keep stderr diagnostics separate from canonical request events."""

    @override
    def emit(self, record: logging.LogRecord) -> None:
        """Never delegate to logging's fallback, which prints the rejected record."""
        try:
            sys.stderr.write(_line(record) + "\n")
        except Exception:
            # Even a failed stream must not change the result of a request.
            return


def _line(record: logging.LogRecord) -> str:
    source = record.name.partition(".")[0]
    message = _MESSAGES.get(record.msg) if isinstance(record.msg, str) else None
    data = {
        "timestamp": datetime.fromtimestamp(record.created, UTC).isoformat(),
        "diagnostic": message or "unclassified",
        "source": source if source in _SOURCES else "other",
        "severity": logging.getLevelName(record.levelno)[:16],
        "service": settings.service_name[:128],
        "version": settings.app_version[:128],
        "revision": (settings.service_revision or "")[:128],
        "environment": settings.environment,
        **diagnostic_context(),
    }
    span = get_current_span().get_span_context()
    if span.is_valid and "request_id" in data:
        data.update(trace_id=format_trace_id(span.trace_id), span_id=format_span_id(span.span_id))
    return json.dumps(data, ensure_ascii=True, separators=(",", ":"))


_lock = RLock()
_owners = 0
_previous: dict[logging.Logger, tuple[list[logging.Handler], bool]] = {}


@contextmanager
def diagnostics() -> Generator[None]:
    """Share one handler across overlapping apps and restore external logging on exit."""
    global _owners
    with _lock:
        if not _owners:
            handler = DiagnosticHandler()
            for name in (*_SOURCES, "uvicorn.error", "uvicorn.asgi", *_SILENCED):
                logger = logging.getLogger(name)
                _previous[logger] = (logger.handlers, logger.propagate)
                logger.handlers = [logging.NullHandler() if name in _SILENCED else handler]
                logger.propagate = False
        _owners += 1
    try:
        yield
    finally:
        with _lock:
            _owners -= 1
            if not _owners:
                for logger, (handlers, propagate) in _previous.items():
                    logger.handlers = handlers
                    logger.propagate = propagate
                _previous.clear()
