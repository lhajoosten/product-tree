"""Exercise inactive-by-default GitHub routes with mock provider traffic."""

import asyncio
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx
import pytest
from app.main import create_app
from app.modules.products.tree.github_connections import connect
from app.modules.products.tree.github_oauth import GitHubOAuth
from app.modules.products.tree.routers import get_oauth
from app.modules.workspaces.entities import Membership
from app.platform.config import settings
from app.platform.database import transaction
from app.platform.http.database import get_database
from pydantic import SecretStr
from sqlalchemy import delete

from .browser import ORIGIN, _clear_identity
from .database import database, engine
from .test_github_connections import _setup


def _mock(request: httpx.Request) -> httpx.Response:
    if request.url.path.endswith("access_token"):
        return httpx.Response(
            200,
            json={
                "access_token": "synthetic-access",
                "token_type": "bearer",
                "expires_in": 3600,
                "refresh_token": "synthetic-refresh",
                "refresh_token_expires_in": 7200,
            },
        )
    if request.url.path == "/user":
        return httpx.Response(200, json={"id": 23, "login": "person"})
    if request.url.path == "/user/installations":
        return httpx.Response(
            200,
            json={
                "total_count": 1,
                "installations": [{"id": 17, "app_id": 11, "suspended_at": None}],
            },
        )
    assert request.url.path == "/user/installations/17/repositories"
    return httpx.Response(
        200,
        json={
            "total_count": 1,
            "repositories": [
                {
                    "id": 31,
                    "name": "widget",
                    "owner": {"login": "acme"},
                    "permissions": {"pull": True},
                }
            ],
        },
    )


@pytest.mark.integration
def test_http_consent_callback_and_pending() -> None:
    """Origin, state, session, and product boundaries hold through the real routes."""

    async def run() -> None:
        await _clear_identity()
        app = create_app()
        app.dependency_overrides[get_database] = lambda: database
        mock_requests: list[httpx.Request] = []

        def respond(request: httpx.Request) -> httpx.Response:
            mock_requests.append(request)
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
                context = await _setup(owner, viewer)
                path = f"/api/workspaces/{context.workspace}/products/{context.product}/github"
                body = {
                    "action": "select_repository",
                    "connection_revision": None,
                    "authorization_revision": None,
                }
                unavailable = await owner.post(path + "/consents", json=body)
                assert unavailable.status_code == 503
                app.dependency_overrides[get_oauth] = lambda: GitHubOAuth(github)
                rejected = await owner.post(
                    path + "/consents", json=body, headers={"Origin": "https://attacker.test"}
                )
                assert rejected.status_code == 403
                forbidden = await viewer.post(path + "/consents", json=body)
                assert forbidden.status_code == 403
                revisions = await owner.get(
                    path + "/consents/revisions", params={"action": "select_repository"}
                )
                assert revisions.status_code == 200
                assert revisions.json() == {
                    "connection_revision": None,
                    "authorization_revision": None,
                }
                stale_body = {**body, "connection_revision": str(uuid4())}
                stale = await owner.post(path + "/consents", json=stale_body)
                assert stale.status_code == 409
                declined = await owner.get(
                    "/api/github/oauth/callback", params={"error": "access_denied"}
                )
                assert declined.status_code == 303
                assert declined.headers["location"] == ORIGIN + "/"
                assert mock_requests == []
                started = await owner.post(path + "/consents", json=body)
                assert started.status_code == 200, started.text
                url = started.json()["authorization_url"]
                state = parse_qs(urlsplit(url).query)["state"][0]
                assert parse_qs(urlsplit(url).query)["code_challenge_method"] == ["S256"]
                stolen = await viewer.get(
                    "/api/github/oauth/callback", params={"state": state, "code": "code"}
                )
                assert stolen.status_code == 303
                assert stolen.headers["location"] == ORIGIN + "/"
                assert mock_requests == []
                callback = await owner.get(
                    "/api/github/oauth/callback", params={"state": state, "code": "code"}
                )
                assert callback.status_code == 303
                assert callback.headers["location"] == ORIGIN + "/"
                assert callback.headers["referrer-policy"] == "no-referrer"
                assert len(mock_requests) == 4
                replay = await owner.get(
                    "/api/github/oauth/callback", params={"state": state, "code": "code"}
                )
                assert replay.status_code == 303
                assert len(mock_requests) == 4
                review = await owner.get(path + "/consents/pending")
                assert review.status_code == 200, review.text
                data = review.json()
                assert len(data) == 1
                assert data[0]["state"] == "ready"
                assert data[0]["confirmation_available"] is False
                assert data[0]["user_id"] == 23
                assert data[0]["candidates"][0]["repository_id"] == 31
                assert "synthetic-access" not in review.text
                assert "synthetic-refresh" not in review.text
                other = await viewer.get(path + "/consents/pending")
                assert other.status_code == 200
                assert other.json() == []
                await context.run(
                    context.owner,
                    "manage_members",
                    lambda op: connect(op, context.product, context.selection()),
                )
                changed = await owner.get(path + "/consents/pending")
                assert changed.status_code == 200
                assert changed.json()[0]["state"] == "stale"
                assert changed.json()[0]["candidates"] == []
                member_revisions = await viewer.get(
                    path + "/consents/revisions", params={"action": "authorize_user"}
                )
                assert member_revisions.status_code == 200
                member_body = {"action": "authorize_user", **member_revisions.json()}
                member_start = await viewer.post(path + "/consents", json=member_body)
                assert member_start.status_code == 200
                injected = await viewer.post(
                    path + "/consents", json={**member_body, "account_id": str(context.account)}
                )
                assert injected.status_code == 422
                async with database.sessions() as db, transaction(db):
                    await db.execute(
                        delete(Membership).where(
                            Membership.workspace_id == context.workspace,
                            Membership.account_id == context.viewer_id,
                        )
                    )
                removed = await viewer.get(path + "/consents/pending")
                assert removed.status_code == 404
                canceled = await owner.delete(path + "/consents/pending/" + data[0]["id"])
                assert canceled.status_code == 204
                assert (await owner.get(path + "/consents/pending")).json() == []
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
