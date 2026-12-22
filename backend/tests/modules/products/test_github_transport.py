"""Opt-in transport configuration and lifecycle are tested without network."""

import asyncio
import logging
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from app.modules.products.tree.github_transport import _new_client, oauth_enabled, oauth_transport
from app.platform.config import settings
from app.platform.observability.diagnostics import diagnostics
from pydantic import SecretStr


@pytest.mark.parametrize(
    "missing",
    [
        "auth_origin",
        "github_app_id",
        "github_client_id",
        "github_client_secret",
        "github_credential_key_id",
        "github_credential_key",
    ],
)
def test_oauth_requires_explicit_complete_configuration(missing: str) -> None:
    """A missing required field never creates a client."""
    options: dict[str, Any] = {
        "enable_github_oauth": True,
        "auth_origin": "https://product.example.test",
        "github_app_id": 11,
        "github_client_id": "client",
        "github_client_secret": SecretStr("secret"),
        "github_credential_key_id": "id",
        "github_credential_key": SecretStr("ab" * 32),
        "authenticator_key": SecretStr("cd" * 32),
    }
    options[missing] = None

    async def run() -> None:
        assert not oauth_enabled()
        with patch("app.modules.products.tree.github_transport._new_client") as factory:
            async with oauth_transport() as transport:
                assert transport is None
            factory.assert_not_called()

    with patch.multiple(settings, **options):
        asyncio.run(run())


def test_oauth_defaults_off_and_client_is_closed() -> None:
    """Opt-in requires both the flag and a complete, explicitly configured App."""
    options: dict[str, Any] = {
        "enable_github_oauth": False,
        "auth_origin": "https://product.example.test",
        "github_app_id": 11,
        "github_client_id": "client",
        "github_client_secret": SecretStr("secret"),
        "github_credential_key_id": "id",
        "github_credential_key": SecretStr("ab" * 32),
        "authenticator_key": SecretStr("cd" * 32),
    }

    async def run() -> None:
        assert not oauth_enabled()
        async with oauth_transport() as transport:
            assert transport is None
        with patch.object(settings, "enable_github_oauth", True):
            async with oauth_transport() as transport:
                assert transport is not None
                assert not transport.client.is_closed
                assert transport.client.trust_env is False
                assert transport.client.follow_redirects is False
                client = transport.client
            assert client.is_closed

    with patch.multiple(settings, **options):
        asyncio.run(run())


def test_http_transport_debug_logs_are_suppressed(caplog: pytest.LogCaptureFixture) -> None:
    """Diagnostics do not forward HTTP client debug records containing secrets."""
    with diagnostics():
        logging.getLogger("httpcore.http11").warning("Authorization: secret-access")
        logging.getLogger("httpx").warning("https://example.test/?code=secret-code")
    assert "secret-access" not in caplog.text
    assert "secret-code" not in caplog.text


def test_client_does_not_reuse_provider_cookies() -> None:
    """An upstream Set-Cookie cannot become another user's request cookie."""
    seen: list[str | None] = []

    def respond(request: httpx.Request) -> httpx.Response:
        seen.append(request.headers.get("cookie"))
        return httpx.Response(
            200, headers={"Set-Cookie": "provider_session=secret; Path=/; Secure"}
        )

    async def run() -> None:
        async with _new_client(httpx.MockTransport(respond)) as client:
            await client.get("https://github.com/first")
            await client.get("https://github.com/second")
            assert len(client.cookies) == 0
        assert seen == [None, None]

    asyncio.run(run())
