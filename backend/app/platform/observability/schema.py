"""Version one of the canonical HTTP event. Only approved metadata belongs here."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID, uuid7

from app.platform.exceptions import FailureCategory
from pydantic import BaseModel, ConfigDict, Field

type Scalar = str | int | float | bool
type Extensions = dict[str, dict[str, Scalar]]
type Outcome = Literal["success", "rejected", "failure", "cancelled"]
type Severity = Literal["info", "warning", "error"]
type Milliseconds = Annotated[float, Field(ge=0)]
type Identifier = Annotated[str, Field(min_length=1, max_length=128)]


class EventContext(BaseModel):
    """Base contract for immutable platform and feature contributions."""

    model_config = ConfigDict(
        extra="forbid",
        frozen=True,
        strict=True,
        str_max_length=256,
        allow_inf_nan=False,
        hide_input_in_errors=True,
        revalidate_instances="always",
    )


class Schema(EventContext):
    """Wire format identity, independent of the deployed application version."""

    name: Literal["product-tree.wide-event"] = "product-tree.wide-event"
    version: Literal[1] = 1


class Event(EventContext):
    """Final measurements for one execution."""

    id: UUID = Field(default_factory=uuid7)
    type: Literal["http.request"] = "http.request"
    timestamp: datetime
    duration_ms: Milliseconds
    outcome: Outcome
    severity: Severity


class Service(EventContext):
    """Deployment metadata shared by all requests in this worker."""

    name: str
    version: str
    environment: str
    revision: str | None = None


class Correlation(EventContext):
    """Only trusted correlation identifiers are propagated."""

    request_id: UUID
    trace_id: Identifier | None = None
    span_id: Identifier | None = None
    execution_id: Identifier | None = None


class Identity(EventContext):
    """An authenticated principal or verified initiator."""

    type: Literal["user", "agent", "service", "system", "anonymous"]
    id: Identifier | None = None
    authentication_method: Identifier | None = None


class User(EventContext):
    """Effective human identity when exercising user authority."""

    id: Identifier


class HTTP(EventContext):
    """Request metadata without raw URLs, headers or bodies."""

    method: str
    route: str | None
    status_code: int | None
    protocol_version: str | None


class Operation(EventContext):
    """Stable behavior name, independent of the URL."""

    name: str = Field(pattern=r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$")


class Readiness(EventContext):
    """Result of the complete database probe, including pool acquisition."""

    available: bool
    duration_ms: Milliseconds


class Database(EventContext):
    """Approved PostgreSQL measurements."""

    system: Literal["postgresql"] = "postgresql"
    readiness: Readiness


class Error(EventContext):
    """Safe classification without exception text or driver parameters."""

    category: FailureCategory | Literal["http"]
    code: Identifier
    handled: bool
    retryable: bool | None = None
    context: dict[str, Scalar] | None = None


class WideEvent(EventContext):
    """Typed envelope serialized once at the end of the HTTP lifecycle."""

    schema_info: Schema = Field(default_factory=Schema, serialization_alias="schema")
    event: Event
    service: Service
    correlation: Correlation
    http: HTTP
    operation: Operation | None = None
    initiator: Identity | None = None
    actor: Identity | None = None
    user: User | None = None
    database: Database | None = None
    error: Error | None = None
    domain: Extensions | None = None
    dependencies: Extensions | None = None
