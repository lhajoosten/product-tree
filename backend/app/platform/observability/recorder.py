"""Contribute to the current request without access to its lifecycle."""

import logging
import re
from collections.abc import Generator
from contextlib import contextmanager, suppress
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Literal
from uuid import UUID

from app.platform.observability.schema import (
    Database,
    Error,
    EventContext,
    Extensions,
    Identity,
    Operation,
    Readiness,
    Scalar,
    User,
)
from pydantic import ConfigDict, TypeAdapter

logger = logging.getLogger(__name__)

_fields = TypeAdapter(
    dict[str, Scalar], config=ConfigDict(strict=True, str_max_length=256, allow_inf_nan=False)
)


class Registry:
    """Bind each feature model to exactly one extension path during composition."""

    def __init__(self, *entries: tuple[str, type[EventContext]]) -> None:
        """Reject conflicting paths and attempts to register a platform field."""
        self._paths: dict[type[EventContext], tuple[str, str]] = {}
        for path, model in entries:
            if not re.fullmatch(r"(domain|dependencies)\.[a-z][a-z0-9_]{0,62}", path):
                raise ValueError(f"Invalid extension path: {path}")
            root, _, key = path.partition(".")
            if model in self._paths or (root, key) in self._paths.values():
                raise ValueError(f"Duplicate event registration: {path}")
            self._paths[model] = (root, key)

    def path(self, model: type[EventContext]) -> tuple[str, str]:
        """Resolve only explicitly registered concrete types."""
        return self._paths[model]


@dataclass(slots=True)
class Contributions:
    """Private working state shared with the lifecycle owner."""

    registry: Registry
    request_id: UUID | None = None
    operation: Operation | None = None
    principal: Identity | None = None
    user: User | None = None
    database: Database | None = None
    error: Error | None = None
    domain: Extensions = field(default_factory=dict)
    dependencies: Extensions = field(default_factory=dict)
    closed: bool = False
    recorder: EventRecorder = field(init=False, repr=False)

    def __post_init__(self) -> None:
        """Expose the same narrow interface through injection and local access."""
        self.recorder = EventRecorder(self)


class ContextWriter:
    """Validate a feature's incremental updates without losing prior accepted values."""

    def __init__(self, state: Contributions, model: type[EventContext]) -> None:
        """Restrict the writer to a single registered model."""
        self._state = state
        self._model = model
        self._active = True

    def __setitem__(self, key: str, value: Scalar) -> None:
        """Update one declared field."""
        self.set(**{key: value})

    def set(self, /, **fields: Scalar) -> None:
        """Commit a validated patch immediately, including during exception unwinding."""
        if self._state.closed or not self._active:
            return
        try:
            root, key = self._state.registry.path(self._model)
            target = self._state.domain if root == "domain" else self._state.dependencies
            context = self._model.model_validate({**target.get(key, {}), **fields})
            values = context.model_dump(mode="json", exclude_none=True)
            if not values.keys() <= self._model.model_fields.keys():
                raise ValueError("Only declared fields may be emitted")
            target[key] = _fields.validate_python(values)
        except Exception:
            # Feature validators and serializers must never interrupt the operation.
            logger.warning("Rejected event context update")

    def close(self) -> None:
        """Disallow writes through a retained scope after exit."""
        self._active = False


class EventRecorder:
    """Narrow application interface for one active operation."""

    def __init__(self, state: Contributions) -> None:
        """Share state without exposing lifecycle methods."""
        self._state = state

    def set_operation(self, name: str) -> None:
        """The first authoritative operation name wins."""
        if not self._state.closed and self._state.operation is None:
            try:
                self._state.operation = Operation(name=name)
            except ValueError:
                logger.warning("Rejected event operation")

    @contextmanager
    def scope(
        self, base: type[EventContext] | EventContext, **initial: Scalar
    ) -> Generator[ContextWriter]:
        """Open a contributor scope without binding or emitting another event."""
        if isinstance(base, EventContext):
            self.add_context(base)
            model = type(base)
        else:
            model = base
        writer = ContextWriter(self._state, model)
        if initial:
            writer.set(**initial)
        try:
            yield writer
        finally:
            writer.close()

    def add_context(self, context: EventContext) -> None:
        """Submit a complete context through the same validation path."""
        writer = ContextWriter(self._state, type(context))
        writer.set(**{name: getattr(context, name) for name in type(context).model_fields})


_current: ContextVar[Contributions | None] = ContextVar("wide_event", default=None)


@contextmanager
def bind(state: Contributions) -> Generator[None]:
    """Restore the parent binding and close this one even when cancelled."""
    token = _current.set(state)
    try:
        yield
    finally:
        state.closed = True
        _current.reset(token)


def current_recorder() -> EventRecorder | None:
    """Allow infrastructure outside a request to operate without telemetry."""
    state = _current.get()
    return state.recorder if state and not state.closed else None


def record_authenticated_user(
    account_id: UUID, method: Literal["session", "passkey", "password_totp"]
) -> None:
    """Bind the first verified human principal for a direct browser request."""
    state = _current.get()
    if state and not state.closed and state.principal is None:
        state.principal = Identity(type="user", id=str(account_id), authentication_method=method)
        state.user = User(id=str(account_id))


def record_error(error: Error) -> None:
    """Retain the first specific classification."""
    state = _current.get()
    if state and not state.closed and state.error is None:
        state.error = error


def record_readiness(*, available: bool, duration_ms: float) -> None:
    """Record the PostgreSQL result only when the adapter actually ran."""
    state = _current.get()
    if state and not state.closed:
        state.database = Database(readiness=Readiness(available=available, duration_ms=duration_ms))


def diagnostic_context() -> dict[str, str]:
    """Project only identifiers already verified in the active request."""
    state = _current.get()
    if state is None or state.closed or state.request_id is None:
        return {}
    fields = {"request_id": str(state.request_id)}
    if state.operation:
        fields["operation"] = state.operation.name[:128]
    if state.principal and state.principal.id:
        fields["actor_id"] = state.principal.id[:128]
    workspace = state.domain.get("workspace", {}).get("id")
    if isinstance(workspace, str):
        with suppress(ValueError):
            fields["workspace_id"] = str(UUID(workspace))
    return fields
