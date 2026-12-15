"""Main entry point for the backend application."""

from typing import Any, override

from app.api.identity import private_responses
from app.api.identity_errors import identity_bindings
from app.api.product_errors import product_bindings
from app.api.routes import authentication, health, products, tree, workspaces
from app.hooks import lifespan
from app.identity.config import configured_browser_identity
from app.identity.events import AuthorizationContext, MembershipContext, WorkspaceContext
from app.platform.config import settings
from app.platform.http.errors import ExceptionRegistry, database_bindings, route_responses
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
        return schema


def create_app() -> ProductAPI:
    """Validate configuration and assemble each application explicitly."""
    configured_browser_identity(settings)
    failures = ExceptionRegistry(*database_bindings, *product_bindings, *identity_bindings)
    api = ProductAPI(failures)
    api.event_registry = Registry(
        ("domain.workspace", WorkspaceContext),
        ("domain.authorization", AuthorizationContext),
        ("domain.membership", MembershipContext),
    )
    for router in (
        health.router,
        authentication.router,
        workspaces.router,
        products.router,
        tree.router,
    ):
        api.include_router(router, prefix="/api")
    return api


app = create_app()
