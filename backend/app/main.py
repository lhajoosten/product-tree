"""Main entry point for the backend application."""

from typing import Any, override

from app.api.identity import private_responses
from app.api.observability import ObservedAPI
from app.api.registry import registry
from app.api.routes import authentication, health, products, tree, workspaces
from app.core.config import settings
from app.core.observability.recorder import Registry
from app.hooks import lifespan
from app.identity.events import AuthorizationContext, MembershipContext, WorkspaceContext
from starlette.types import ASGIApp


class ProductAPI(ObservedAPI):
    """Include the reusable failure union during offline client generation."""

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
            registry.add_components(components)
        return schema


app = ProductAPI(
    responses=registry.responses(),
    title=settings.app_name,
    version=settings.app_version,
    debug=settings.debug,
    lifespan=lifespan,
)

app.event_registry = Registry(
    ("domain.workspace", WorkspaceContext),
    ("domain.authorization", AuthorizationContext),
    ("domain.membership", MembershipContext),
)
registry.install(app)
app.include_router(health.router, prefix="/api")

app.include_router(authentication.router, prefix="/api")
app.include_router(workspaces.router, prefix="/api")
app.include_router(products.router, prefix="/api")
app.include_router(tree.router, prefix="/api")
