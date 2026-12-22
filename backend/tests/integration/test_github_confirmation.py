"""Confirm GitHub candidates through real routes and transactions, using mock HTTP."""

import asyncio
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from app.main import create_app
from app.modules.products.tree.entities import (
    GitHubAuthorization,
    GitHubConnection,
    GitHubCredentialMaterial,
    GitHubPendingConsent,
)
from app.modules.products.tree.github_connections import revoke
from app.modules.products.tree.github_consent import ConsentChanged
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
from .test_github_http import _mock


async def _issue(client: httpx.AsyncClient, path: str, action: str) -> dict:
    revisions = await client.get(path + "/consents/revisions", params={"action": action})
    assert revisions.status_code == 200, revisions.text
    started = await client.post(path + "/consents", json={"action": action, **revisions.json()})
    assert started.status_code == 200, started.text
    state = parse_qs(urlsplit(started.json()["authorization_url"]).query)["state"][0]
    response = await client.get(
        "/api/github/oauth/callback", params={"state": state, "code": "code"}
    )
    assert response.status_code == 303
    pending = await client.get(path + "/consents/pending")
    assert pending.status_code == 200, pending.text
    return next(row for row in pending.json() if row["state"] == "ready")


def _body(pending: dict) -> dict:
    return {
        "user_id": pending["user_id"],
        "login": pending["login"],
        "candidate": pending["candidates"][0],
        "connection_revision": pending["connection_revision"],
        "authorization_revision": pending["authorization_revision"],
    }


@pytest.mark.integration
def test_confirm_connection_and_individual_authorization() -> None:
    """Revalidate explicit facts and atomically persist each member's grant."""

    async def run() -> None:
        await _clear_identity()
        app = create_app()
        app.dependency_overrides[get_database] = lambda: database
        requests: list[str] = []
        bad_identity = False
        bad_app = False
        ambiguous = False

        def respond(request: httpx.Request) -> httpx.Response:
            requests.append(request.url.path)
            if bad_identity and request.url.path == "/user":
                return httpx.Response(200, json={"id": 99, "login": "other"})
            if ambiguous and request.url.path == "/user/installations/17/repositories":
                return httpx.Response(
                    200,
                    json={
                        "total_count": 2,
                        "repositories": [
                            {
                                "id": 31,
                                "name": "widget",
                                "owner": {"login": "acme"},
                                "permissions": {"pull": True},
                            },
                            {
                                "id": 31,
                                "name": "other",
                                "owner": {"login": "acme"},
                                "permissions": {"pull": True},
                            },
                        ],
                    },
                )
            if bad_app and request.url.path == "/user/installations":
                return httpx.Response(
                    200,
                    json={
                        "total_count": 1,
                        "installations": [{"id": 17, "app_id": 12, "suspended_at": None}],
                    },
                )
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
                selected = await _issue(owner, path, "select_repository")
                body = _body(selected)
                endpoint = path + "/consents/pending/" + selected["id"] + "/confirm"
                before = len(requests)
                wrong = {**body, "candidate": {**body["candidate"], "repository_id": 999}}
                assert (await owner.post(endpoint, json=wrong)).status_code == 409
                assert len(requests) == before
                wrong_installation = {
                    **body,
                    "candidate": {**body["candidate"], "installation_id": 999},
                }
                assert (await owner.post(endpoint, json=wrong_installation)).status_code == 409
                assert len(requests) == before
                assert (await viewer.post(endpoint, json=body)).status_code == 409
                bad_identity = True
                assert (await owner.post(endpoint, json=body)).status_code == 409
                bad_identity = False
                bad_app = True
                assert (await owner.post(endpoint, json=body)).status_code == 409
                bad_app = False
                ambiguous = True
                assert (await owner.post(endpoint, json=body)).status_code == 409
                ambiguous = False
                with patch(
                    "app.modules.products.tree.github_confirmation.store_verified",
                    new=AsyncMock(side_effect=ConsentChanged()),
                ):
                    assert (await owner.post(endpoint, json=body)).status_code == 409
                async with database.sessions() as db:
                    assert (
                        await db.get(GitHubConnection, (context.workspace, context.product)) is None
                    )
                    assert await db.get(GitHubPendingConsent, selected["id"]) is not None
                response = await owner.post(endpoint, json=body)
                assert response.status_code == 204, response.text
                assert (await owner.post(endpoint, json=body)).status_code == 409
                async with database.sessions() as db:
                    connection = await db.get(
                        GitHubConnection, (context.workspace, context.product)
                    )
                    authorization = await db.get(
                        GitHubAuthorization, (context.workspace, context.product, context.account)
                    )
                    assert connection is not None
                    assert connection.repository_id == 31
                    assert authorization is not None
                    assert authorization.github_user_id == 23
                    material = await db.get(GitHubCredentialMaterial, authorization.credential_ref)
                    assert material is not None
                    assert b"synthetic-access" not in material.access_ciphertext
                    original_ref = authorization.credential_ref
                member = await _issue(viewer, path, "authorize_user")
                member_endpoint = path + "/consents/pending/" + member["id"] + "/confirm"
                member_response = await viewer.post(member_endpoint, json=_body(member))
                assert member_response.status_code == 204, member_response.text
                async with database.sessions() as db:
                    own = await db.get(
                        GitHubAuthorization, (context.workspace, context.product, context.account)
                    )
                    other = await db.get(
                        GitHubAuthorization, (context.workspace, context.product, context.viewer_id)
                    )
                    assert own is not None
                    assert own.credential_ref == original_ref
                    assert other is not None
                    assert other.github_user_id == 23
                    assert await db.get(GitHubCredentialMaterial, other.credential_ref) is not None
                duplicate = await _issue(viewer, path, "authorize_user")
                duplicate_endpoint = path + "/consents/pending/" + duplicate["id"] + "/confirm"
                outcomes = await asyncio.gather(
                    viewer.post(duplicate_endpoint, json=_body(duplicate)),
                    viewer.post(duplicate_endpoint, json=_body(duplicate)),
                )
                assert sorted(response.status_code for response in outcomes) == [204, 409]
                pending_revoke = await _issue(viewer, path, "authorize_user")
                async with database.sessions() as db:
                    current = await db.get(
                        GitHubAuthorization, (context.workspace, context.product, context.viewer_id)
                    )
                    assert current is not None
                    current_revision = current.revision
                await context.run(
                    viewer, "read_content", lambda op: revoke(op, context.product, current_revision)
                )
                before_revoke = len(requests)
                revoke_url = path + "/consents/pending/" + pending_revoke["id"] + "/confirm"
                assert (
                    await viewer.post(revoke_url, json=_body(pending_revoke))
                ).status_code == 409
                assert len(requests) == before_revoke
                pending_removed = await _issue(viewer, path, "authorize_user")
                async with database.sessions() as db, transaction(db):
                    await db.execute(
                        delete(Membership).where(
                            Membership.workspace_id == context.workspace,
                            Membership.account_id == context.viewer_id,
                        )
                    )
                removed_url = path + "/consents/pending/" + pending_removed["id"] + "/confirm"
                before_removed = len(requests)
                assert (
                    await viewer.post(removed_url, json=_body(pending_removed))
                ).status_code == 404
                assert len(requests) == before_removed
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


@pytest.mark.integration
def test_confirmation_rejects_corruption_expiry_and_repository_race() -> None:
    """Failures preserve the pending record and never persist an unreviewed grant."""

    async def run() -> None:
        import json
        from datetime import UTC, datetime, timedelta
        from uuid import UUID, uuid4

        from app.modules.products.tree.github_connections import connect
        from app.modules.products.tree.github_pending import _scope
        from app.modules.products.tree.github_secrets import configured_key, seal, unseal
        from sqlalchemy import update

        await _clear_identity()
        app = create_app()
        app.dependency_overrides[get_database] = lambda: database
        calls: list[str] = []
        race = False

        async def respond(request: httpx.Request) -> httpx.Response:
            calls.append(request.url.path)
            if race and request.url.path == "/user":
                await context.run(
                    owner,
                    "manage_members",
                    lambda op: connect(
                        op,
                        context.product,
                        context.selection().model_copy(update={"repository_id": 32}),
                    ),
                )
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
                pending = await _issue(owner, path, "select_repository")
                endpoint = path + "/consents/pending/" + pending["id"] + "/confirm"
                body = _body(pending)
                wrong_workspace = endpoint.replace(str(context.workspace), str(uuid4()))
                assert (await owner.post(wrong_workspace, json=body)).status_code == 404
                pending_id = UUID(pending["id"])
                async with database.sessions() as db:
                    row = await db.get(GitHubPendingConsent, pending_id)
                    assert row is not None
                    ciphertext, expires = row.ciphertext, row.expires_at
                    scope = _scope(row)
                    key = configured_key()
                    payload = json.loads(unseal(key, row.key_id, scope, ciphertext))
                    payload["access_expires_at"] = (
                        datetime.now(UTC) - timedelta(seconds=1)
                    ).isoformat()
                    expired_token = seal(key, scope, json.dumps(payload).encode())
                async with database.sessions() as db, transaction(db):
                    await db.execute(
                        update(GitHubPendingConsent)
                        .where(GitHubPendingConsent.id == pending_id)
                        .values(ciphertext=expired_token)
                    )
                before = len(calls)
                assert (await owner.post(endpoint, json=body)).status_code == 409
                assert len(calls) == before
                async with database.sessions() as db, transaction(db):
                    await db.execute(
                        update(GitHubPendingConsent)
                        .where(GitHubPendingConsent.id == pending_id)
                        .values(ciphertext=ciphertext[:-1] + bytes([ciphertext[-1] ^ 1]))
                    )
                before = len(calls)
                assert (await owner.post(endpoint, json=body)).status_code == 503
                assert len(calls) == before
                async with database.sessions() as db, transaction(db):
                    await db.execute(
                        update(GitHubPendingConsent)
                        .where(GitHubPendingConsent.id == pending_id)
                        .values(
                            ciphertext=ciphertext,
                            expires_at=datetime.now(UTC) - timedelta(seconds=1),
                        )
                    )
                assert (await owner.post(endpoint, json=body)).status_code == 409
                assert len(calls) == before
                async with database.sessions() as db, transaction(db):
                    await db.execute(
                        update(GitHubPendingConsent)
                        .where(GitHubPendingConsent.id == pending_id)
                        .values(expires_at=expires)
                    )
                race = True
                assert (await owner.post(endpoint, json=body)).status_code == 409
                async with database.sessions() as db:
                    connection = await db.get(
                        GitHubConnection, (context.workspace, context.product)
                    )
                    assert connection is not None
                    assert connection.repository_id == 32
                    assert (
                        await db.get(
                            GitHubAuthorization,
                            (context.workspace, context.product, context.account),
                        )
                        is None
                    )
                    assert await db.get(GitHubPendingConsent, pending_id) is not None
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
