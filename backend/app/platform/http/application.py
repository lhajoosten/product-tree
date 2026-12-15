"""Common HTTP assembly, independent of capability policy."""

from collections.abc import Callable
from typing import Any, override

from app.platform.config import settings
from app.platform.http.errors import ExceptionRegistry, route_responses
from app.platform.http.observability import WideEventMiddleware
from app.platform.observability.recorder import Registry
from fastapi import FastAPI
from starlette.types import ASGIApp, Lifespan


class Application(FastAPI):
    """Own the exception, event and schema registries for one application."""

    def __init__(
        self,
        *,
        failures: ExceptionRegistry,
        events: Registry | None = None,
        lifespan: Lifespan[FastAPI] | None = None,
        schema_aliases: tuple[tuple[str, str], ...] = (),
        response_policy: Callable[[ASGIApp], ASGIApp] | None = None,
    ) -> None:
        """Install the same failure definitions for HTTP and offline export."""
        super().__init__(
            responses=route_responses(),
            title=settings.app_name,
            version=settings.app_version,
            debug=settings.debug,
            lifespan=lifespan,
        )
        self.event_registry = events if events is not None else Registry()
        self.failures = failures
        self.schema_aliases = schema_aliases
        self.response_policy = response_policy
        failures.install(self)

    @override
    def build_middleware_stack(self) -> ASGIApp:
        """Both outer wrappers must see Starlette's server-generated errors."""
        stack = WideEventMiddleware(super().build_middleware_stack(), self.event_registry)
        return self.response_policy(stack) if self.response_policy else stack

    @override
    def openapi(self) -> dict[str, Any]:
        """Extend FastAPI's cached schema once."""
        schema = super().openapi()
        components = schema.setdefault("components", {}).setdefault("schemas", {})
        if "ApiFailure" not in components:
            self.failures.add_components(components)
            for original, alias in self.schema_aliases:
                if original in components:
                    components.setdefault(alias, {**components[original], "title": alias})
            # FastAPI lists direct parameters before dependencies. Preserve URL order for clients.
            for path, operations in schema["paths"].items():
                for operation in operations.values():
                    if parameters := operation.get("parameters"):
                        parameters.sort(
                            key=lambda field: (
                                path.index("{" + field["name"] + "}")
                                if field["in"] == "path"
                                else len(path)
                            )
                        )
        return schema
