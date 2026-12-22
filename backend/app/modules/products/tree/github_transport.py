"""Optional private HTTP transport for GitHub App authorization only."""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from http.cookiejar import CookieJar, DefaultCookiePolicy

import httpx
from app.modules.products.tree.github_read import TIMEOUT_SECONDS
from app.modules.products.tree.github_secrets import GitHubSecretsUnavailable, configured_app
from app.modules.workspaces.public import browser_origin
from app.platform.config import settings


@dataclass(frozen=True)
class GitHubTransport:
    """A private client owned and closed by the application lifespan."""

    client: httpx.AsyncClient = field(repr=False)


def oauth_enabled() -> bool:
    """Require explicit opt-in, origin, dedicated App settings and encryption key."""
    if not settings.enable_github_oauth or settings.auth_origin is None:
        return False
    try:
        configured_app()
        return browser_origin() is not None
    except GitHubSecretsUnavailable, ValueError:
        return False


def _new_client(transport: httpx.AsyncBaseTransport | None = None) -> httpx.AsyncClient:
    # A shared pool must never retain a provider session across user grants.
    cookies = CookieJar(policy=DefaultCookiePolicy(allowed_domains=[]))
    return httpx.AsyncClient(
        timeout=TIMEOUT_SECONDS,
        follow_redirects=False,
        trust_env=False,
        cookies=cookies,
        transport=transport,
    )


@asynccontextmanager
async def oauth_transport() -> AsyncGenerator[GitHubTransport | None]:
    """Never create a client for an unconfigured or disabled deployment."""
    if not oauth_enabled():
        yield None
        return
    async with _new_client() as client:
        yield GitHubTransport(client)
