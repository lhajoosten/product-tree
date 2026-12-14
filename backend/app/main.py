"""Main entry point for the backend application."""

from typing import Any, override

from app.api.errors import registry
from app.api.observability import ObservedAPI
from app.api.routes import authentication, health, workspaces
from app.core.config import settings
from app.hooks import lifespan


class ProductAPI(ObservedAPI):
    """Include the reusable failure union during offline client generation."""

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

registry.install(app)
app.include_router(health.router, prefix="/api")

app.include_router(authentication.router, prefix="/api")
app.include_router(workspaces.router, prefix="/api")
