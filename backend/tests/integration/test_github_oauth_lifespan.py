"""Application-owned opt-in OAuth wiring with mocked GitHub and real PostgreSQL."""

import asyncio
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from app.main import create_app
from app.modules.products.tree.github_transport import GitHubTransport
from app.platform.config import settings
from pydantic import SecretStr
from starlette.types import Receive, Scope, Send

from .browser import ORIGIN, _clear_identity
from .database import engine
from .test_github_connections import _setup
from .test_github_http import _mock


@pytest.mark.integration
def test_configured_lifespan_uses_mock_transport(capfd: pytest.CaptureFixture[str]) -> None:
    """The real route uses the lifespan client and drops OAuth query parameters."""
    observed_state: list[str] = []

    async def run() -> None:
        await _clear_identity()
        app = create_app()
        requests: list[httpx.Request] = []

        def respond(request: httpx.Request) -> httpx.Response:
            requests.append(request)
            return _mock(request)

        github = httpx.AsyncClient(transport=httpx.MockTransport(respond))
        try:
            with patch(
                "app.modules.products.tree.github_transport._new_client", return_value=github
            ):
                async with app.router.lifespan_context(app) as state:
                    assert state is not None
                    assert isinstance(state["github_transport"], GitHubTransport)

                    async def asgi(scope: Scope, receive: Receive, send: Send) -> None:
                        scope["state"] = dict(state)
                        await app(scope, receive, send)

                    async with (
                        httpx.AsyncClient(
                            transport=httpx.ASGITransport(app=asgi),
                            base_url=ORIGIN,
                            headers={"Origin": ORIGIN},
                        ) as owner,
                        httpx.AsyncClient(
                            transport=httpx.ASGITransport(app=asgi),
                            base_url=ORIGIN,
                            headers={"Origin": ORIGIN},
                        ) as viewer,
                    ):
                        context = await _setup(owner, viewer)
                        path = (
                            f"/api/workspaces/{context.workspace}/products/{context.product}/github"
                        )
                        assert (await owner.get(path + "/connection")).json()["available"] is True
                        with patch.object(settings, "github_client_id", None):
                            assert (await owner.get(path + "/connection")).json()[
                                "available"
                            ] is False
                        body = {
                            "action": "select_repository",
                            "connection_revision": None,
                            "authorization_revision": None,
                        }
                        started = await owner.post(path + "/consents", json=body)
                        assert started.status_code == 200
                        params = parse_qs(urlsplit(started.json()["authorization_url"]).query)
                        assert params["redirect_uri"] == [ORIGIN + "/api/github/oauth/callback"]
                        observed_state.append(params["state"][0])
                        callback = await owner.get(
                            "/api/github/oauth/callback",
                            params={"state": params["state"][0], "code": "synthetic-oauth-code"},
                        )
                        assert callback.status_code == 303
                        assert callback.headers["location"] == ORIGIN + "/"
                        assert len(requests) == 4
                        assert (await owner.get(path + "/consents/pending")).json()[0][
                            "state"
                        ] == "ready"
                assert github.is_closed
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.multiple(
        settings,
        enable_github_oauth=True,
        auth_origin=ORIGIN,
        github_app_id=11,
        github_client_id="test-client",
        github_client_secret=SecretStr("synthetic-client-secret"),
        github_credential_key_id="test-v1",
        github_credential_key=SecretStr("ab" * 32),
        authenticator_key=SecretStr("cd" * 32),
    ):
        asyncio.run(run())
    output = capfd.readouterr()
    assert len(observed_state) == 1
    assert observed_state[0] not in output.out + output.err
    for secret in (
        "synthetic-oauth-code",
        "synthetic-client-secret",
        "synthetic-access",
        "synthetic-refresh",
    ):
        assert secret not in output.out + output.err
