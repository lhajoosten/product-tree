"""Measure SQLAlchemy boundaries without touching SQL, bindings or driver messages."""

import asyncio
import logging
from collections.abc import Generator
from contextlib import contextmanager
from time import perf_counter
from typing import override

from app.platform.observability.telemetry import Telemetry
from opentelemetry.metrics import Histogram, Observation
from opentelemetry.trace import SpanKind, StatusCode
from sqlalchemy import event
from sqlalchemy.engine import Connection, ExceptionContext, ExecutionContext
from sqlalchemy.exc import TimeoutError as PoolTimeout
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.pool import AsyncAdaptedQueuePool, PoolProxiedConnection

logger = logging.getLogger(__name__)


class Measurement:
    """One timed operation with an optional active HTTP parent."""

    def __init__(self, telemetry: Telemetry, name: str, histogram: Histogram) -> None:
        """Create a sibling of other database operations under the active span."""
        self.started = perf_counter()
        self.histogram = histogram
        self.span = telemetry.tracer.start_span(
            name, kind=SpanKind.CLIENT, attributes={"db.system.name": "postgresql"}
        )

    @classmethod
    def start(cls, telemetry: Telemetry, name: str, histogram: Histogram) -> Measurement | None:
        """A failed SDK hook cannot prevent a database operation."""
        try:
            return cls(telemetry, name, histogram)
        except Exception:
            logger.warning("Could not start database measurement")
            return None

    def finish(self, outcome: str) -> None:
        """Record a bounded classification without recording an exception."""
        try:
            self.span.set_attribute("db.outcome", outcome)
            if outcome != "success":
                self.span.set_status(StatusCode.ERROR)
            self.span.end()
            self.histogram.record(perf_counter() - self.started, {"db.outcome": outcome})
        except Exception:
            # Never mask a driver error or lose a checked-out connection.
            logger.warning("Could not finish database measurement")


class ObservedPool(AsyncAdaptedQueuePool):
    """Time the entire checkout, including queueing, connection setup and pre-ping."""

    instrumentation: DatabaseTelemetry | None = None

    @property
    def capacity(self) -> int:
        """SQLAlchemy 2.0 exposes size publicly but keeps the overflow limit on the pool."""
        return self.size() + self._max_overflow

    @override
    def connect(self) -> PoolProxiedConnection:
        """Checkout events alone miss timeouts because they run after acquisition."""
        observer = self.instrumentation
        if observer is None:
            return super().connect()
        measurement = Measurement.start(
            observer.telemetry, "postgresql.acquire", observer.acquisition
        )
        outcome = "error"
        try:
            connection = super().connect()
            outcome = "success"
            return connection
        except PoolTimeout:
            outcome = "timeout"
            raise
        except asyncio.CancelledError:
            outcome = "cancelled"
            raise
        finally:
            if measurement:
                measurement.finish(outcome)


class DatabaseTelemetry:
    """Own listeners for the lifetime of one app and one pool."""

    def __init__(self, telemetry: Telemetry, pool: ObservedPool) -> None:
        """Sample usage at collection time and time each statement separately."""
        self.telemetry = telemetry
        meter = telemetry.database_meter
        self.acquisition = meter.create_histogram(
            "db.pool.acquire.duration",
            unit="s",
            explicit_bucket_boundaries_advisory=telemetry.buckets,
        )
        self.query = meter.create_histogram(
            "db.query.duration", unit="s", explicit_bucket_boundaries_advisory=telemetry.buckets
        )
        meter.create_observable_gauge(
            "db.pool.used", callbacks=[lambda _: [Observation(pool.checkedout())]]
        )
        meter.create_observable_gauge(
            "db.pool.capacity", callbacks=[lambda _: [Observation(pool.capacity)]]
        )

    def before(
        self,
        conn: Connection,
        cursor: object,
        statement: str,
        parameters: object,
        context: ExecutionContext,
        executemany: bool,
    ) -> None:
        """A cursor execution context is shared with the matching completion callbacks."""
        context.__dict__["product_tree_measurement"] = Measurement.start(
            self.telemetry, "postgresql.query", self.query
        )

    def after(
        self,
        conn: Connection,
        cursor: object,
        statement: str,
        parameters: object,
        context: ExecutionContext,
        executemany: bool,
    ) -> None:
        """Complete a successful cursor execution."""
        self._finish(context, "success")

    def error(self, exception_context: ExceptionContext) -> None:
        """Ignore pool pre-ping and other failures outside a statement execution."""
        if exception_context.execution_context is not None:
            self._finish(exception_context.execution_context, "error")

    @staticmethod
    def _finish(context: ExecutionContext, outcome: str) -> None:
        measurement = context.__dict__.pop("product_tree_measurement", None)
        if isinstance(measurement, Measurement):
            measurement.finish(outcome)


@contextmanager
def observe_database(engine: AsyncEngine, telemetry: Telemetry | None) -> Generator[None]:
    """Attach only after migration and detach before SDK shutdown and disposal."""
    pool = engine.pool
    if telemetry is None or not isinstance(pool, ObservedPool):
        yield
        return
    observer = DatabaseTelemetry(telemetry, pool)
    listeners = {
        "before_cursor_execute": observer.before,
        "after_cursor_execute": observer.after,
        "handle_error": observer.error,
    }
    for name, handler in listeners.items():
        event.listen(engine.sync_engine, name, handler)
    pool.instrumentation = observer
    try:
        yield
    finally:
        pool.instrumentation = None
        for name, handler in listeners.items():
            event.remove(engine.sync_engine, name, handler)
