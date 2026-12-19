"""Local PostgreSQL statistics collector, isolated from the application and its pool."""

import signal
from collections.abc import Sequence
from pathlib import Path
from threading import Event
from typing import Protocol

import psycopg
from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.sdk.resources import Resource

# Only public aggregate counters and a cluster-wide count of ungranted locks.
_STATISTICS = """
    SELECT numbackends, xact_commit, xact_rollback, deadlocks,
           (SELECT count(*) FROM pg_catalog.pg_locks WHERE NOT granted)
    FROM pg_catalog.pg_stat_database WHERE datname = current_database()
"""
_FIELDS = ("connections", "commits", "rollbacks", "deadlocks", "lock_waits")


class GaugeWriter(Protocol):
    """The synchronous gauge operation used by the collector."""

    def set(self, amount: int | float) -> None:
        """Record the current sample."""
        ...


def _collect(
    connection: psycopg.Connection,
    stop: Event,
    available: GaugeWriter,
    gauges: Sequence[GaugeWriter],
) -> None:
    while not stop.is_set():
        row = connection.execute(_STATISTICS).fetchone()
        if row is None:
            raise RuntimeError("Missing current database statistics")
        for gauge, value in zip(gauges, row, strict=True):
            gauge.set(value)
        available.set(1)
        stop.wait(5)


def _poll(
    stop: Event, password: str, available: GaugeWriter, gauges: Sequence[GaugeWriter]
) -> None:
    while not stop.is_set():
        try:
            with psycopg.connect(
                host="postgres",
                dbname="product_tree",
                user="product_tree_metrics",
                password=password,
                autocommit=True,
                connect_timeout=2,
                application_name="product-tree-metrics",
            ) as connection:
                _collect(connection, stop, available, gauges)
        except psycopg.Error:
            available.set(0)
            stop.wait(5)


def main() -> None:
    """Poll every five seconds and reconnect independently after a database outage."""
    stop = Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    password = Path("/run/secrets/metrics_password").read_text()
    reader = PeriodicExportingMetricReader(
        OTLPMetricExporter(endpoint="http://grafana:4318/v1/metrics", timeout=1),
        export_interval_millis=5000,
    )
    provider = MeterProvider(
        resource=Resource({"service.name": "product-tree-postgres"}),
        metric_readers=[reader],
        shutdown_on_exit=False,
    )
    meter = provider.get_meter("product_tree.postgres")
    available = meter.create_gauge("postgres.up")
    gauges = [meter.create_gauge("postgres." + name) for name in _FIELDS]
    try:
        _poll(stop, password, available, gauges)
    finally:
        provider.shutdown(timeout_millis=2000)


if __name__ == "__main__":
    main()
