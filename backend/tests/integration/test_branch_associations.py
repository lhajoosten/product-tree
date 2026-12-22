"""Branch links are scoped, verified, and survive task movement."""

import asyncio
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx
import pytest
from app.main import create_app
from app.modules.products.tree.branch_associations import get_branch_provider
from app.modules.products.tree.pull_requests import Grant
from app.platform.config import settings
from app.platform.http.database import get_database

from .browser import ORIGIN, Authenticator, _bootstrap, _clear_identity, _enroll, _sign_in
from .database import database, engine


class Provider:
    """Controlled grant and branch head without network access."""

    grant: Grant | None = None
    head: str | None = "a" * 40

    async def current_grant(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> Grant | None:
        """Return the controlled grant."""
        return self.grant

    async def lookup_branch(self, grant: Grant, ref: str) -> str | None:
        """Return the controlled branch state."""
        return self.head if ref == "feature/work" else None


@pytest.mark.integration
def test_branch_links_require_reviewed_head_and_current_scope() -> None:
    """Many links remain distinct and stale heads require explicit review."""

    async def verify() -> None:
        await _clear_identity()
        provider = Provider()
        app = create_app()
        app.dependency_overrides[get_database] = lambda: database
        app.dependency_overrides[get_branch_provider] = lambda: provider
        transport = httpx.ASGITransport(app=app)
        async with (
            httpx.AsyncClient(
                transport=transport, base_url=ORIGIN, headers={"Origin": ORIGIN}
            ) as owner,
            httpx.AsyncClient(
                transport=transport, base_url=ORIGIN, headers={"Origin": ORIGIN}
            ) as anonymous,
            httpx.AsyncClient(
                transport=transport, base_url=ORIGIN, headers={"Origin": ORIGIN}
            ) as editor,
        ):
            _, account, workspace, _ = await _bootstrap(owner)
            root = f"/api/workspaces/{workspace}"
            product = (await owner.post(root + "/products", json={"name": "Product"})).json()["id"]
            tree = f"{root}/products/{product}/tree"
            epic = (
                await owner.post(tree, json={"kind": "epic", "name": "Epic", "release_id": None})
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

            async def make_pbi(name: str) -> str:
                response = await owner.post(
                    tree,
                    json={"kind": "pbi", "name": name, "feature_id": feature, "release_id": None},
                )
                assert response.status_code == 200
                return response.json()["id"]

            first, second = await make_pbi("First"), await make_pbi("Second")
            path = f"{tree}/pbis/{first}/branch"
            other = f"{tree}/pbis/{second}/branch"
            body = {"ref": "feature/work", "head": "a" * 40, "repository_id": 31}
            provider.grant = Grant(account, UUID(workspace), UUID(product), "acme", "widget", 31)
            assert (await anonymous.put(path, json=body)).status_code == 401
            invite = await owner.post(root + "/invitations", json={"role": "editor"})
            key = Authenticator()
            await _enroll(editor, invite.json()["token"], "Editor", key)
            assert (await _sign_in(editor, key)).status_code == 204
            assert (await editor.put(path, json=body)).status_code == 403
            foreign_workspace = str(uuid4())
            assert (
                await owner.put(path.replace(workspace, foreign_workspace), json=body)
            ).status_code == 404
            assert (
                await owner.put(path.replace(first, str(uuid4())), json=body)
            ).status_code == 404
            assert (await owner.put(path, json={**body, "ref": "../bad"})).status_code == 400
            repeated = await asyncio.gather(owner.put(path, json=body), owner.put(path, json=body))
            assert [response.status_code for response in repeated] == [204, 204]
            assert (await owner.put(other, json=body)).status_code == 204
            result = await owner.get(path, params={"ref": body["ref"]})
            assert result.status_code == 200
            assert {entry["pbi_name"] for entry in result.json()["work"]} == {"First", "Second"}
            provider.head = "b" * 40
            assert (await owner.put(path, json=body)).status_code == 409
            updated = {**body, "head": "b" * 40}
            assert (await owner.put(path, json=updated)).status_code == 409
            assert (
                await owner.put(path, json={**updated, "previous_head": "a" * 40})
            ).status_code == 204
            provider.head = None
            result = await owner.get(path, params={"ref": body["ref"]})
            assert result.status_code == 200
            assert result.json()["current_head"] is None
            assert (await owner.put(other, json=body)).status_code == 404
            assert (await owner.request("DELETE", path, json=updated)).status_code == 204
            assert (await owner.request("DELETE", path, json=updated)).status_code == 204
            assert len((await owner.get(other, params={"ref": body["ref"]})).json()["work"]) == 1
            provider.head = "a" * 40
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
            assert (await owner.put(path, json={**body, "task_id": task})).status_code == 404
            assert (await owner.put(other, json={**body, "task_id": task})).status_code == 204
            move = {
                "kind": "task",
                "id": task,
                "source": {"id": second, "release_id": None, "sprint_id": None, "revision": 1},
                "destination": {"id": first, "release_id": None, "sprint_id": None, "revision": 0},
                "criterion_ids": [],
            }
            assert (await owner.put(tree + "/move", json=move)).status_code == 204
            moved = (await owner.get(path, params={"ref": body["ref"]})).json()["work"]
            assert any(row["pbi_id"] == first and row["task_id"] == task for row in moved)
            saved = await owner.get(path + "/links", params={"task_id": task})
            assert saved.status_code == 200
            assert saved.json()[0]["ref"] == body["ref"]
            provider.grant = Grant(account, UUID(workspace), UUID(product), "acme", "other", 32)
            assert (await owner.put(path, json=body)).status_code == 409
            assert (await owner.get(path + "/links", params={"task_id": task})).json() == []
            provider.grant = Grant(uuid4(), UUID(workspace), UUID(product), "acme", "widget", 31)
            assert (await owner.get(path, params={"ref": body["ref"]})).status_code == 404
            provider.grant = None
            assert (await owner.get(other, params={"ref": body["ref"]})).status_code == 404
            app.dependency_overrides[get_branch_provider] = lambda: None
            assert (await owner.get(other, params={"ref": body["ref"]})).status_code == 503

    async def run() -> None:
        try:
            await verify()
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(run())
