"""Local GitHub settings status and disconnection stay scoped to the actor."""

import asyncio
from unittest.mock import patch
from uuid import uuid4

import httpx
import pytest
from app.main import create_app
from app.modules.products.tree.github_oauth import GitHubOAuth
from app.modules.products.tree.routers import get_oauth
from app.platform.config import settings
from app.platform.http.database import get_database
from pydantic import SecretStr

from .browser import ORIGIN, _clear_identity
from .database import database, engine
from .test_github_confirmation import _body, _issue
from .test_github_connections import _setup
from .test_github_http import _mock


@pytest.mark.integration
def test_status_and_local_disconnect() -> None:
    """Only an Owner disconnects the repository; a member removes their own grant."""

    async def run() -> None:
        await _clear_identity()
        app = create_app()
        app.dependency_overrides[get_database] = lambda: database
        calls: list[str] = []

        def respond(request: httpx.Request) -> httpx.Response:
            calls.append(request.url.path)
            return _mock(request)

        try:
            async with (
                httpx.AsyncClient(transport=httpx.MockTransport(respond)) as github,
                httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app),
                    base_url=ORIGIN,
                    headers={"Origin": ORIGIN},
                ) as owner,
                httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app),
                    base_url=ORIGIN,
                    headers={"Origin": ORIGIN},
                ) as viewer,
            ):
                app.dependency_overrides[get_oauth] = lambda: GitHubOAuth(github)
                context = await _setup(owner, viewer)
                path = f"/api/workspaces/{context.workspace}/products/{context.product}/github"
                empty = await owner.get(path + "/connection")
                assert empty.status_code == 200
                assert empty.json() == {
                    "available": True,
                    "connection": None,
                    "authorization": None,
                }
                pending = await _issue(owner, path, "select_repository")
                endpoint = path + "/consents/pending/" + pending["id"] + "/confirm"
                assert (await owner.post(endpoint, json=_body(pending))).status_code == 204
                status = (await owner.get(path + "/connection")).json()
                assert status["connection"]["repository_id"] == 31
                assert status["authorization"]["github_user_id"] == 23
                assert "synthetic-access" not in str(status)
                origin_denied = await owner.post(
                    path + "/connection/disconnect",
                    json={"revision": status["connection"]["revision"]},
                    headers={"Origin": "https://attacker.example"},
                )
                assert origin_denied.status_code == 403
                stale = await owner.post(
                    path + "/connection/disconnect", json={"revision": str(uuid4())}
                )
                assert stale.status_code == 409
                app.dependency_overrides.pop(get_oauth)
                unavailable = await owner.get(path + "/connection")
                assert unavailable.json()["available"] is False
                app.dependency_overrides[get_oauth] = lambda: GitHubOAuth(github)
                viewer_status = (await viewer.get(path + "/connection")).json()
                assert viewer_status["authorization"] is None
                denied = await viewer.post(
                    path + "/connection/disconnect",
                    json={"revision": status["connection"]["revision"]},
                )
                assert denied.status_code == 403
                wrong_scope = path.replace(str(context.workspace), str(uuid4()))
                assert (await viewer.get(wrong_scope + "/connection")).status_code == 404
                member = await _issue(viewer, path, "authorize_user")
                assert (
                    await viewer.post(
                        path + "/consents/pending/" + member["id"] + "/confirm", json=_body(member)
                    )
                ).status_code == 204
                revision = (await viewer.get(path + "/connection")).json()["authorization"][
                    "revision"
                ]
                before = len(calls)
                assert (
                    await viewer.post(
                        path + "/authorization/disconnect", json={"revision": revision}
                    )
                ).status_code == 204
                assert len(calls) == before
                assert (await viewer.get(path + "/connection")).json()["authorization"] is None
                assert (await owner.get(path + "/connection")).json()["authorization"] is not None
                assert (
                    await owner.post(
                        path + "/connection/disconnect",
                        json={"revision": status["connection"]["revision"]},
                    )
                ).status_code == 204
                assert len(calls) == before
                disconnected = (await owner.get(path + "/connection")).json()
                assert disconnected["connection"] is None
                assert disconnected["authorization"] is None
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.multiple(
        settings,
        auth_origin=ORIGIN,
        github_app_id=11,
        github_client_id="test-client",
        github_client_secret=SecretStr("synthetic-client-secret"),
        github_credential_key_id="test-v1",
        github_credential_key=SecretStr("ab" * 32),
        authenticator_key=SecretStr("cd" * 32),
    ):
        asyncio.run(run())
