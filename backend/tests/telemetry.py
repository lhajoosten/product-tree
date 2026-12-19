"""Decode the complete OTLP batches received by the test collectors."""

from opentelemetry.proto.collector.logs.v1.logs_service_pb2 import ExportLogsServiceRequest
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import ExportTraceServiceRequest
from opentelemetry.proto.logs.v1.logs_pb2 import LogRecord
from opentelemetry.proto.trace.v1.trace_pb2 import Span


def log_records(batches: list[bytes]) -> list[LogRecord]:
    """Return all records in wire order across resource and scope groups."""
    resources = [
        resource
        for data in batches
        for resource in ExportLogsServiceRequest.FromString(data).resource_logs
    ]
    return [
        record
        for resource in resources
        for scope in resource.scope_logs
        for record in scope.log_records
    ]


def trace_spans(batches: list[bytes]) -> list[Span]:
    """Return all spans in wire order across resource and scope groups."""
    resources = [
        resource
        for data in batches
        for resource in ExportTraceServiceRequest.FromString(data).resource_spans
    ]
    return [
        span for resource in resources for scope in resource.scope_spans for span in scope.spans
    ]
