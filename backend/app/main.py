"""Main entry point for the backend application."""

from typing import Any, override

from app.hooks import lifespan
from app.modules.identity.config import configured_browser_identity
from app.modules.identity.dependencies import private_responses
from app.modules.identity.http_errors import identity_bindings
from app.modules.identity.routers import authentication_router
from app.modules.products import routers as products
from app.modules.products.tree import routers as tree
from app.modules.products.tree.http_errors import tree_bindings
from app.modules.workspaces import enrollment
from app.modules.workspaces import routers as workspaces
from app.modules.workspaces.events import AuthorizationContext, MembershipContext, WorkspaceContext
from app.platform.config import settings
from app.platform.http import health
from app.platform.http.errors import (
    ExceptionRegistry,
    database_bindings,
    declare_responses,
    route_responses,
)
from app.platform.http.observability import ObservedAPI
from app.platform.observability.recorder import Registry
from starlette.types import ASGIApp


class ProductAPI(ObservedAPI):
    """Include the reusable failure union during offline client generation."""

    def __init__(self, failures: ExceptionRegistry) -> None:
        """Use the same bindings for request handling and offline schema generation."""
        super().__init__(
            responses=route_responses(),
            title=settings.app_name,
            version=settings.app_version,
            debug=settings.debug,
            lifespan=lifespan,
        )
        self.failures = failures
        failures.install(self)

    @override
    def build_middleware_stack(self) -> ASGIApp:
        """Cover both handled failures and server-generated errors."""
        return private_responses(super().build_middleware_stack())

    @override
    def openapi(self) -> dict[str, Any]:
        """Extend FastAPI's cached schema once."""
        schema = super().openapi()
        components = schema["components"]["schemas"]
        if "ApiFailure" not in components:
            self.failures.add_components(components)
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


def create_app() -> ProductAPI:
    """Validate configuration and assemble each application explicitly."""
    configured_browser_identity(settings)
    product_router = products.product_router()
    product_bindings = declare_responses(product_router, *database_bindings, *identity_bindings)
    failures = ExceptionRegistry(
        *database_bindings, *tree_bindings, *product_bindings, *identity_bindings
    )
    api = ProductAPI(failures)
    api.event_registry = Registry(
        ("domain.workspace", WorkspaceContext),
        ("domain.authorization", AuthorizationContext),
        ("domain.membership", MembershipContext),
    )
    for router in (
        health.router,
        authentication_router(enrollment),
        workspaces.router,
        product_router,
        tree.router,
    ):
        api.include_router(router, prefix="/api")
    return api


app = create_app()
