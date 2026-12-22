"""Persisted PR links retain scope, authorization and repository identity."""

import asyncio
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx
import pytest
from app.main import create_app
from app.modules.products.tree.entities import PullRequestAssociation
from app.modules.products.tree.pull_requests import Grant, PullRequest, get_provider
from app.platform.config import settings
from app.platform.http.database import get_database
from sqlalchemy import func, select

from .browser import ORIGIN, Authenticator, _bootstrap, _clear_identity, _enroll, _sign_in
from .database import database, engine


class Provider:
    """A current external grant and a controlled provider response."""

    def __init__(self) -> None:
        """Start without access."""
        self.grant: Grant | None = None
        self.result: PullRequest | None = PullRequest("Fix", "open", "a" * 40, "feature/checkout")

    async def current_grant(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> Grant | None:
        """Return the current grant."""
        return self.grant

    async def lookup(self, grant: Grant, number: int) -> PullRequest | None:
        """Return a fixture or deny the read."""
        return self.result


@pytest.mark.integration
def test_association_scope_and_persistence() -> None:
    """One PR may link many visible items; same numbers in different repositories stay distinct."""

    async def verify() -> None:
        await _clear_identity()
        provider = Provider()
        app = create_app()
        app.dependency_overrides[get_database] = lambda: database
        app.dependency_overrides[get_provider] = lambda: provider
        transport = httpx.ASGITransport(app=app)
        try:
            async with (
                httpx.AsyncClient(
                    transport=transport, base_url=ORIGIN, headers={"Origin": ORIGIN}
                ) as owner,
                httpx.AsyncClient(
                    transport=transport, base_url=ORIGIN, headers={"Origin": ORIGIN}
                ) as editor,
                httpx.AsyncClient(
                    transport=transport, base_url=ORIGIN, headers={"Origin": ORIGIN}
                ) as anonymous,
            ):
                _, account, workspace, _ = await _bootstrap(owner)
                root = f"/api/workspaces/{workspace}"
                product = (await owner.post(root + "/products", json={"name": "Product"})).json()[
                    "id"
                ]
                tree = f"{root}/products/{product}/tree"
                epic = (
                    await owner.post(
                        tree, json={"kind": "epic", "name": "Epic", "release_id": None}
                    )
                ).json()["id"]
                feature = (
                    await owner.post(
                        tree,
                        json={
                            "kind": "feature",
                            "name": "Feature",
                            "epic_id": epic,
                            "release_id": None,
                        },
                    )
                ).json()["id"]

                async def pbi(name: str) -> str:
                    response = await owner.post(
                        tree,
                        json={
                            "kind": "pbi",
                            "name": name,
                            "feature_id": feature,
                            "release_id": None,
                        },
                    )
                    assert response.status_code == 200
                    return response.json()["id"]

                first, second = await pbi("First"), await pbi("Second")
                task_response = await owner.put(
                    f"{tree}/pbis/{second}/specification",
                    json={
                        "kind": "task",
                        "revision": 0,
                        "id": None,
                        "name": "Task",
                        "change": "Change",
                        "limits": "",
                        "criterion_ids": [],
                    },
                )
                assert task_response.status_code == 200
                task = task_response.json()["tasks"][0]["id"]
                url = "https://github.com/acme/one/pull/42"
                path = f"{tree}/pbis/{first}/pull-request/associations"
                second_path = path.replace(first, second)
                provider.grant = Grant(account, UUID(workspace), UUID(product), "acme", "one", 101)
                link = {"url": url, "task_id": None, "kind": "implements"}
                task_link = {"url": url, "task_id": task, "kind": "related"}

                assert (await anonymous.put(path, json=link)).status_code == 401
                invite = await owner.post(root + "/invitations", json={"role": "editor"})
                key = Authenticator()
                await _enroll(editor, invite.json()["token"], "Editor", key)
                assert (await _sign_in(editor, key)).status_code == 204
                assert (await editor.put(path, json=link)).status_code == 403
                assert (
                    await owner.put(path.replace(first, str(uuid4())), json=link)
                ).status_code == 404
                assert (await owner.put(path, json={**link, "task_id": task})).status_code == 404
                assert (await owner.put(path, json=link)).status_code == 204
                assert (await owner.put(path, json=link)).status_code == 204
                assert (await owner.put(second_path, json=task_link)).status_code == 204
                assert (await owner.get(path)).status_code == 422
                assert (await owner.get(path, params={"url": "x" * 513})).status_code == 422
                assert (
                    await owner.get(path, params={"url": url, "branch": "x" * 256})
                ).status_code == 422
                assert (
                    await owner.get(path, params={"url": url, "task_id": "bad"})
                ).status_code == 422
                assert (
                    await owner.get(second_path, params={"url": url, "task_id": task})
                ).status_code == 200
                result = await owner.get(path, params={"url": url})
                assert result.status_code == 200
                assert result.json()["head_ref"] == "feature/checkout"
                assert {
                    (row["pbi_name"], row["task_name"], row["kind"])
                    for row in result.json()["work"]
                } == {("First", None, "implements"), ("Second", "Task", "related")}
                assert (await owner.get(path, params={"url": url, "branch": "other"})).json()[
                    "work"
                ] == []
                async with database.sessions() as db:
                    assert (
                        await db.scalar(select(func.count()).select_from(PullRequestAssociation))
                        == 2
                    )

                renamed_url = "https://github.com/acme/renamed/pull/42"
                provider.grant = Grant(
                    account, UUID(workspace), UUID(product), "acme", "renamed", 101
                )
                renamed = (await owner.get(path, params={"url": renamed_url})).json()["work"]
                assert len(renamed) == 2
                provider.grant = Grant(account, UUID(workspace), UUID(product), "acme", "one", 101)
                provider.result = PullRequest("Fix", "open", "a" * 40)
                assert (await owner.put(path, json=link)).status_code == 503
                provider.result = PullRequest("Fix", "open", "a" * 40, "feature/checkout")
                other_url = "https://github.com/acme/two/pull/42"
                provider.grant = Grant(account, UUID(workspace), UUID(product), "acme", "two", 202)
                assert (await owner.put(path, json={**link, "url": other_url})).status_code == 204
                other = (await owner.get(path, params={"url": other_url})).json()["work"]
                assert len(other) == 1
                assert other[0]["pbi_id"] == first
                assert (await owner.get(path, params={"url": url})).status_code == 404
                provider.grant = Grant(account, UUID(workspace), UUID(product), "acme", "one", 101)
                assert (
                    await owner.request("DELETE", path, json={**link, "kind": "related"})
                ).status_code == 409
                assert (await owner.request("DELETE", path, json=link)).status_code == 204
                assert (await owner.request("DELETE", path, json=link)).status_code == 204
                remaining = (await owner.get(path, params={"url": url})).json()["work"]
                assert len(remaining) == 1
                assert remaining[0]["task_id"] == task
                move = {
                    "kind": "task",
                    "id": task,
                    "source": {"id": second, "release_id": None, "sprint_id": None, "revision": 1},
                    "destination": {
                        "id": first,
                        "release_id": None,
                        "sprint_id": None,
                        "revision": 0,
                    },
                    "criterion_ids": [],
                }
                assert (await owner.put(tree + "/move", json=move)).status_code == 204
                moved = (await owner.get(path, params={"url": url})).json()["work"]
                assert len(moved) == 1
                assert moved[0]["pbi_id"] == first
                assert moved[0]["task_id"] == task
                provider.grant = None
                assert (await owner.get(path, params={"url": url})).status_code == 404
                assert (await owner.put(path, json=link)).status_code == 404
                provider.grant = Grant(account, UUID(workspace), UUID(product), "acme", "one")
                assert (await owner.put(path, json=link)).status_code == 503
                provider.grant = Grant(account, UUID(workspace), UUID(product), "acme", "one", 101)
                provider.result = None
                assert (await owner.put(path, json=link)).status_code == 404
                provider.result = PullRequest("Fix", "open", "a" * 40, "feature/checkout")
                assert (
                    await owner.put(
                        path, json={**link, "url": "https://evil.example/acme/one/pull/42"}
                    )
                ).status_code == 400
                app.dependency_overrides[get_provider] = lambda: None
                assert (await owner.put(path, json=link)).status_code == 503
                assert (await owner.get(path, params={"url": url})).status_code == 503
                async with database.sessions() as db:
                    assert (
                        await db.scalar(select(func.count()).select_from(PullRequestAssociation))
                        == 2
                    )
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(verify())
