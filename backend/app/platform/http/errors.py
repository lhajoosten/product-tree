"""Translate registered failures at the HTTP boundary."""

from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from functools import reduce
from http import HTTPStatus
from operator import getitem, or_
from typing import TYPE_CHECKING, Literal, cast, get_args
from uuid import UUID

from app.platform.config import settings
from app.platform.database import DatabaseError, DataIntegrityError
from app.platform.exceptions import (
    ApplicationException,
    Definition,
    FailureContext,
    Failures,
    PublicException,
    declared_failures,
)
from app.platform.observability.recorder import record_error
from app.platform.observability.schema import Error, EventContext
from fastapi import APIRouter, FastAPI, Request, Response
from fastapi.dependencies.models import Dependant
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from fastapi.utils import is_body_allowed_for_status_code
from pydantic import BaseModel, Field, RootModel, ValidationError, create_model
from pydantic_core import ErrorType
from starlette.exceptions import HTTPException

if TYPE_CHECKING:
    from typing_extensions import TypeForm


class Problem(BaseModel):
    """Stable code and correlation alongside the existing human-readable detail."""

    request_id: UUID
    detail: str


class IntegrityProblem(Problem):
    """A transaction conflicted with a constraint."""

    code: Literal["data_integrity"]


class DatabaseProblem(Problem):
    """A transaction failed."""

    code: Literal["database_error"]


class UnexpectedProblem(Problem):
    """An unhandled server failure."""

    code: Literal["unexpected"]


class HTTPProblem(Problem):
    """An HTTP rejection."""

    code: Literal["http_error"]


class FieldIssue(BaseModel):
    """Field feedback without rejected values or validator messages."""

    loc: list[str | int]
    type: str
    msg: str = "Invalid value"


class ValidationProblem(BaseModel):
    """Keep FastAPI's list-shaped validation detail."""

    code: Literal["validation_error"]
    request_id: UUID
    detail: list[FieldIssue]


class DatabaseDiagnostics(EventContext):
    """Allowlisted driver-independent diagnostics."""

    connection_invalidated: bool


@dataclass(frozen=True)
class Binding:
    """Public response and independent event projection for a concrete failure."""

    exception: type[ApplicationException]
    response: type[Problem]
    detail: str
    diagnostics: type[EventContext] | None = None
    headers: tuple[tuple[str, str], ...] = ()

    def __post_init__(self) -> None:
        """Only explicit static challenges and retry delays may cross this boundary."""
        if len(dict(self.headers)) != len(self.headers):
            raise ValueError("Duplicate response header")
        for name, value in self.headers:
            if name not in {"Retry-After", "WWW-Authenticate"}:
                raise ValueError("Unsupported response header")
            if not value.strip() or not value.isascii() or not value.isprintable():
                raise ValueError("Invalid response header")
            if name == "Retry-After" and not value.isdecimal():
                raise ValueError("Invalid retry delay")

    @property
    def status(self) -> int:
        """Map application behavior to HTTP only here."""
        return {
            "conflict": 409,
            "internal": 500,
            "dependency": 503,
            "timeout": 504,
            "validation": 422,
            "invalid": 400,
            "unauthenticated": 401,
            "forbidden": 403,
            "not_found": 404,
            "rate_limited": 429,
        }[self.exception.definition.category]


def _render(
    body: Problem | ValidationProblem,
    status: int,
    error: Error,
    headers: Mapping[str, str] | None = None,
) -> Response:
    record_error(error)
    if not is_body_allowed_for_status_code(status):
        return Response(status_code=status, headers=headers)
    return JSONResponse(body.model_dump(mode="json"), status_code=status, headers=headers)


def _parameter_fields(source: str, alias: str, annotation: object) -> set[str]:
    if isinstance(annotation, type) and issubclass(annotation, BaseModel):
        return {field.alias or name for name, field in annotation.model_fields.items()}
    return {alias} if source != "body" else set()


def _declared_fields(request: Request) -> dict[str, set[str]]:
    route = request.scope.get("route")
    if not isinstance(route, APIRoute):
        return {}
    params = route.dependant
    sources = {
        "body": params.body_params,
        "query": params.query_params,
        "path": params.path_params,
        "header": params.header_params,
        "cookie": params.cookie_params,
    }
    fields: dict[str, set[str]] = {source: set() for source in sources}
    for source, parameters in sources.items():
        for param in parameters:
            fields[source].update(
                _parameter_fields(source, param.alias, param.field_info.annotation)
            )
    return fields


def _location(fields: dict[str, set[str]], loc: tuple[str | int, ...]) -> list[str | int]:
    # Only echo declared top-level fields. Deeper segments can contain arbitrary map keys.
    if not loc or not isinstance(loc[0], str) or loc[0] not in fields:
        return []
    source = loc[0]
    if len(loc) > 1 and loc[1] in fields[source]:
        return [source, loc[1]]
    return [source]


async def _validation(request: Request, exc: Exception) -> Response:
    if not isinstance(exc, RequestValidationError):
        raise exc
    fields = _declared_fields(request)
    issues = []
    for item in exc.errors():
        kind = item["type"]
        issues.append(
            FieldIssue(
                loc=_location(fields, item["loc"]),
                type=kind if kind in get_args(ErrorType) else "invalid",
            )
        )
    body = ValidationProblem(
        code="validation_error", request_id=request.state.request_id, detail=issues
    )
    return _render(body, 422, Error(category="validation", code=body.code, handled=True))


async def _http(request: Request, exc: Exception) -> Response:
    if not isinstance(exc, HTTPException):
        raise exc
    status = exc.status_code
    detail = HTTPStatus(status).phrase if status in HTTPStatus else "HTTP error"
    body = HTTPProblem(code="http_error", request_id=request.state.request_id, detail=detail)
    return _render(body, status, Error(category="http", code=body.code, handled=True), exc.headers)


async def _unexpected(request: Request, _: Exception) -> Response:
    # Starlette's server error middleware re-raises after sending the response.
    body = UnexpectedProblem(
        code="unexpected", request_id=request.state.request_id, detail="Internal Server Error"
    )
    return _render(body, 500, Error(category="internal", code=body.code, handled=False))


def _variant_key(model: type[BaseModel]) -> tuple[bool, str]:
    """Keep framework failures first, then sort by stable component name."""
    return model not in (UnexpectedProblem, ValidationProblem, IntegrityProblem), model.__name__


def _variant(models: list[type[BaseModel]]) -> type[BaseModel]:
    if len(models) == 1:
        return models[0]
    models = sorted(models, key=_variant_key)
    return create_model(
        "Or".join(model.__name__ for model in models),
        __base__=RootModel,
        root=(reduce(or_, models), Field(discriminator="code")),
    )


def route_responses(
    *exceptions: type[ApplicationException],
    bindings: tuple[Binding, ...] = (),
    validation: bool = False,
) -> dict[int | str, dict[str, object]]:
    """Group only applicable variants by status for a route."""
    groups: dict[int, list[type[BaseModel]]] = {500: [UnexpectedProblem]}
    if validation:
        groups[422] = [ValidationProblem]
    by_exception = {binding.exception: binding for binding in bindings}
    headers: dict[int, set[str]] = {}
    for exception in dict.fromkeys(exceptions):
        binding = by_exception[exception]
        for name, _ in binding.headers:
            headers.setdefault(binding.status, set()).add(name)
        groups.setdefault(binding.status, []).append(binding.response)
    responses: dict[int | str, dict[str, object]] = {}
    for status, models in sorted(groups.items()):
        response: dict[str, object] = {
            "model": _variant(models),
            "description": HTTPStatus(status).phrase,
        }
        if status in headers:
            response["headers"] = {
                name: {"schema": {"type": "string"}} for name in sorted(headers[status])
            }
        responses[status] = response
    return responses


def _nodes(node: Dependant) -> Iterator[Dependant]:
    for dependency in node.dependencies:
        yield from _nodes(dependency)
    yield node


def _has_inputs(node: Dependant) -> bool:
    return any(
        (
            node.path_params,
            node.query_params,
            node.body_params,
            node.cookie_params,
            node.header_params,
        )
    )


class ApplicationRoute(APIRoute):
    """Collect provider and endpoint declarations during application assembly."""

    failures: Failures | None = None

    def provider_failures(self, failures: Failures) -> Failures:
        """Allow the transport adapter to narrow conditional provider failures."""
        return failures

    def document(self, known: dict[type[ApplicationException], Binding]) -> None:
        """Compile a route against the application's shared response models."""
        nodes = list(_nodes(self.dependant))
        providers = tuple(
            dict.fromkeys(
                failure for node in nodes[:-1] for failure in declared_failures(node.call)
            )
        )
        self.failures = tuple(
            dict.fromkeys((*self.provider_failures(providers), *declared_failures(self.endpoint)))
        )
        for failure in self.failures:
            if failure not in known:
                known[failure] = _public_binding(failure, self.path)
        generated = route_responses(
            *self.failures,
            bindings=tuple(known.values()),
            validation=any(_has_inputs(node) for node in nodes),
        )
        for status, response in generated.items():
            existing = self.responses.pop(str(status), {}) | self.responses.get(status, {})
            if isinstance(headers := response.get("headers"), dict):
                response["headers"] = headers | existing.get("headers", {})
            self.responses[status] = existing | response

    def check_failure(self, exc: ApplicationException) -> None:
        """Surface contract drift locally while preserving registered responses in deployments."""
        if self.failures is None or type(exc) in self.failures:
            return
        if settings.environment in {"test", "development"}:
            raise RuntimeError(f"Undeclared {type(exc).__name__} on {self.path}") from exc


def _public_binding(exception: type[ApplicationException], path: str) -> Binding:
    if not issubclass(exception, PublicException):
        raise ValueError(f"Missing HTTP binding for {exception.__name__} on {path}")
    # The discriminator is known only after the concrete exception is declared.
    code_type = cast("TypeForm[str]", getitem(Literal, exception.definition.code))
    model = create_model(
        f"{exception.__name__}Problem",
        __base__=Problem,
        __doc__=exception.__doc__,
        code=(code_type, ...),
    )
    return Binding(exception, model, exception.message)


def declare_responses(routers: tuple[APIRouter, ...], *bindings: Binding) -> tuple[Binding, ...]:
    """Share one generated model per failure across all routers before inclusion."""
    known = {binding.exception: binding for binding in bindings}
    if len(known) != len(bindings):
        raise ValueError("Duplicate explicit exception binding")
    for router in routers:
        for route in router.routes:
            if not isinstance(route, ApplicationRoute):
                raise TypeError("Declared responses require an ApplicationRoute")
            route.document(known)
    return tuple(known.values())


class ExceptionRegistry:
    """Validate once at composition and share bindings with offline schema export."""

    def __init__(self, *bindings: Binding) -> None:
        """Reserve framework codes and reject ambiguous registration."""
        self.bindings: dict[type[ApplicationException], Binding] = {}
        self.models: list[type[BaseModel]] = [ValidationProblem, HTTPProblem, UnexpectedProblem]
        codes = {"validation_error", "http_error", "unexpected"}
        for binding in bindings:
            definition = getattr(binding.exception, "definition", None)
            if not isinstance(definition, Definition):
                raise ValueError(f"Missing definition for {binding.exception.__name__}")
            code = definition.code
            if code in codes:
                raise ValueError(f"Duplicate error code: {code}")
            field = binding.response.model_fields.get("code")
            if field is None or get_args(field.annotation) != (code,):
                raise ValueError(f"Response must declare literal code {code}")
            public = binding.response.model_fields.get("context")
            if public is not None:
                projection = public.annotation
                if not (
                    isinstance(projection, type)
                    and issubclass(projection, BaseModel)
                    and not issubclass(projection, FailureContext)
                ):
                    raise ValueError(f"Declare a separate public context model for {code}")
            codes.add(code)
            self.bindings[binding.exception] = binding
            self.models.append(binding.response)

    def install(self, app: FastAPI) -> None:
        """Register one handler for the application hierarchy."""
        app.add_exception_handler(ApplicationException, self.handle)
        app.add_exception_handler(RequestValidationError, _validation)
        app.add_exception_handler(HTTPException, _http)
        app.add_exception_handler(Exception, _unexpected)

    async def handle(self, request: Request, exc: Exception) -> Response:
        """Project only explicitly declared attributes from private context."""
        if not isinstance(exc, ApplicationException):
            raise exc
        route = request.scope.get("route")
        if isinstance(route, ApplicationRoute):
            route.check_failure(exc)
        if type(exc) not in self.bindings:
            raise exc
        binding = self.bindings[type(exc)]
        definition = exc.definition
        fields: dict[str, object] = {
            "code": definition.code,
            "request_id": request.state.request_id,
            "detail": binding.detail,
        }
        if "context" in binding.response.model_fields:
            fields["context"] = exc.context
        body = binding.response.model_validate(fields, from_attributes=True)
        error = Error(
            category=definition.category,
            code=definition.code,
            retryable=definition.retryable,
            handled=True,
        )
        if binding.diagnostics:
            try:
                diagnostics = binding.diagnostics.model_validate(exc.context, from_attributes=True)
                error = Error(
                    **error.model_dump(exclude_none=True),
                    context=diagnostics.model_dump(exclude_none=True),
                )
            except ValidationError:
                # A rejected telemetry contribution must never change the HTTP result.
                pass
        return _render(body, binding.status, error, dict(binding.headers))

    def add_components(self, components: dict[str, object]) -> None:
        """Expose a shared client decoder without claiming every endpoint raises every error."""
        variant = _variant(self.models)
        schema = variant.model_json_schema(ref_template="#/components/schemas/{model}")
        components.update(schema.pop("$defs"))
        schema["title"] = "ApiFailure"
        components["ApiFailure"] = schema


database_bindings = (
    Binding(
        DataIntegrityError,
        IntegrityProblem,
        "The operation conflicts with a data constraint.",
        DatabaseDiagnostics,
    ),
    Binding(DatabaseError, DatabaseProblem, "The database operation failed.", DatabaseDiagnostics),
)
