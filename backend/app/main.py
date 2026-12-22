"""Main entry point for the backend application."""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from app.hooks import lifespan
from app.modules.accounts.routers import account_router
from app.modules.agents.routers import agent_router
from app.modules.authn.config import configured_browser_identity
from app.modules.authn.dependencies import private_responses
from app.modules.authn.routers import authentication_router
from app.modules.products import routers as products
from app.modules.products.tree import routers as tree
from app.modules.workspaces import enrollment
from app.modules.workspaces import routers as workspaces
from app.modules.workspaces.events import AuthorizationContext, MembershipContext, WorkspaceContext
from app.platform.config import settings
from app.platform.http import health
from app.platform.http.application import Application, HTTPPolicy
from app.platform.http.database import Database
from app.platform.http.errors import (
    ExceptionRegistry,
    database_bindings,
    declare_responses,
)
from app.platform.observability.recorder import Registry
from app.platform.observability.telemetry import Telemetry
from fastapi import FastAPI


@asynccontextmanager
async def application_lifespan(
    app: FastAPI,
) -> AsyncGenerator[dict[str, Database | Telemetry | tree.GitHubTransport | None]]:
    """Own optional capability resources within the application lifespan."""
    async with lifespan(app) as state, tree.oauth_transport() as github:
        yield {**state, "github_transport": github}


def create_app() -> Application:
    """Validate configuration and assemble each application explicitly."""
    configured_browser_identity(settings)
    routers = (
        authentication_router(enrollment),
        account_router(),
        workspaces.workspace_router(),
        products.product_router(),
        tree.github_router(),
        tree.tree_router(),
        tree.recovery_router(),
        agent_router(),
    )
    failures = ExceptionRegistry(*declare_responses(routers, *database_bindings))
    events = Registry(
        ("domain.workspace", WorkspaceContext),
        ("domain.authorization", AuthorizationContext),
        ("domain.membership", MembershipContext),
    )
    api = Application(
        policy=HTTPPolicy(
            schema_aliases=(
                (
                    "PermissionDeniedProblemOrRequestOriginRejectedProblem",
                    "RequestOriginRejectedProblemOrPermissionDeniedProblem",
                ),
                (
                    "FreshAuthenticationRequiredProblemOrPermissionDeniedProblemOrRequestOriginRejectedProblem",
                    "PermissionDeniedProblemOrRequestOriginRejectedProblemOrFreshAuthenticationRequiredProblem",
                ),
                (
                    "IntegrityProblemOrIdentityConflictProblemOrLastOwnerRequiredProblem",
                    "IntegrityProblemOrLastOwnerRequiredProblemOrIdentityConflictProblem",
                ),
            ),
            response_policy=private_responses,
        ),
        failures=failures,
        events=events,
        lifespan=application_lifespan,
    )
    for router in (health.router, *routers):
        api.include_router(router, prefix="/api")
    return api


app = create_app()
