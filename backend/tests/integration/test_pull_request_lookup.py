"""Exercise pull request lookup through real workspace and product access."""

import asyncio
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx
import pytest
from app.main import create_app
from app.modules.products.tree.pull_requests import Grant, PullRequest, get_provider
from app.platform.config import settings
from app.platform.http.database import get_database

from .browser import ORIGIN, _bootstrap, _clear_identity
from .database import database, engine


class Provider:
    """An explicitly granted repository without live GitHub access."""

    def __init__(self) -> None:
        """Start without any external grant."""
        self.grant: Grant | None = None
        self.result: PullRequest | None = PullRequest("Example", "open", "a" * 40)
        self.calls = 0

    async def current_grant(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> Grant | None:
        """Return the current fixture grant."""
        return self.grant

    async def lookup(self, grant: Grant, number: int) -> PullRequest | None:
        """Return the fixture result or a revoked/missing result."""
        self.calls += 1
        return self.result


@pytest.mark.integration
def test_scoped_lookup() -> None:
    """Only a signed-in member with the matching resource and external grant can read."""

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
                ) as stranger,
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
                pbi = (
                    await owner.post(
                        tree,
                        json={
                            "kind": "pbi",
                            "name": "PBI",
                            "feature_id": feature,
                            "release_id": None,
                        },
                    )
                ).json()["id"]
                sibling = (
                    await owner.post(
                        tree,
                        json={
                            "kind": "pbi",
                            "name": "Sibling",
                            "feature_id": feature,
                            "release_id": None,
                        },
                    )
                ).json()["id"]
                other_product = (
                    await owner.post(root + "/products", json={"name": "Other"})
                ).json()["id"]
                other_workspace = (
                    await owner.post("/api/workspaces/", json={"name": "Other"})
                ).json()["id"]
                provider.grant = Grant(account, UUID(workspace), UUID(product), "acme", "widget")
                path = f"{tree}/pbis/{pbi}/pull-request"
                params = {"url": "https://github.com/acme/widget/pull/42"}

                assert (await stranger.get(path, params=params)).status_code == 401
                assert (
                    await owner.get(path.replace(workspace, str(uuid4())), params=params)
                ).status_code == 404
                assert (
                    await owner.get(path.replace(pbi, str(uuid4())), params=params)
                ).status_code == 404
                assert (
                    await owner.get(path, params={**params, "task_id": str(uuid4())})
                ).status_code == 404
                assert (
                    await owner.get(path.replace(workspace, other_workspace), params=params)
                ).status_code == 404
                assert (
                    await owner.get(path.replace(product, other_product), params=params)
                ).status_code == 404
                assert provider.calls == 0
                task_response = await owner.put(
                    f"{tree}/pbis/{pbi}/specification",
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
                assert (
                    await owner.get(path.replace(pbi, sibling), params={**params, "task_id": task})
                ).status_code == 404
                assert (
                    await owner.get(path, params={**params, "task_id": task})
                ).status_code == 200
                response = await owner.get(path, params=params)
                assert response.status_code == 200
                assert response.json()["title"] == "Example"
                provider.grant = None
                assert (await owner.get(path, params=params)).status_code == 404
                assert provider.calls == 2
                provider.grant = Grant(account, UUID(workspace), UUID(product), "acme", "widget")
                provider.result = None
                assert (await owner.get(path, params=params)).status_code == 404
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(verify())
