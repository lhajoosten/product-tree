"""Exercise scoped pull request intents against PostgreSQL."""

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
        if ref == "feature/work":
            return self.head
        if ref in {"main", "release/next", "develop"}:
            return "c" * 40
        return None


@pytest.mark.integration
def test_intents_preserve_scope_and_revalidate_before_preview() -> None:
    """Freeze authorized proposals and revalidate current provider evidence."""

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

            pbi = await make_pbi("First")
            branch = f"{tree}/pbis/{pbi}/branch"
            path = f"{tree}/pbis/{pbi}/pull-request/intents"
            provider.grant = Grant(account, UUID(workspace), UUID(product), "acme", "widget", 31)
            link = {"ref": "feature/work", "head": "a" * 40, "repository_id": 31}
            assert (await owner.put(branch, json=link)).status_code == 204
            proposal = {
                "id": str(uuid4()),
                "repository_id": 31,
                "head_ref": "feature/work",
                "head_sha": "a" * 40,
                "base_ref": "main",
                "title": "Change",
                "body": "Details",
                "kind": "implements",
                "authorize": True,
            }
            assert (await anonymous.post(path, json=proposal)).status_code == 401
            invite = await owner.post(root + "/invitations", json={"role": "editor"})
            key = Authenticator()
            await _enroll(editor, invite.json()["token"], "Editor", key)
            assert (await _sign_in(editor, key)).status_code == 204
            assert (await editor.post(path, json=proposal)).status_code == 403
            assert (
                await owner.post(path, json={**proposal, "authorize": False})
            ).status_code == 422

            repeated = await asyncio.gather(
                owner.post(path, json=proposal), owner.post(path, json=proposal)
            )
            assert [response.status_code for response in repeated] == [200, 200]
            assert repeated[0].json() == repeated[1].json()
            assert repeated[0].json()["state"] == "pending"
            assert (
                await owner.post(path, json={**proposal, "title": "Different"})
            ).status_code == 409
            competing = {**proposal, "id": str(uuid4())}
            assert (await owner.post(path, json=competing)).status_code == 409
            other_base = {**competing, "base_ref": "release/next"}
            assert (await owner.post(path, json=other_base)).status_code == 200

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
            task = task_response.json()["tasks"][0]["id"]
            assert (await owner.put(branch, json={**link, "task_id": task})).status_code == 204
            task_proposal = {
                **proposal,
                "id": str(uuid4()),
                "task_id": task,
                "kind": "related",
                "base_ref": "develop",
            }
            task_result = await owner.post(path, json=task_proposal)
            assert task_result.status_code == 200
            assert (task_result.json()["task_id"], task_result.json()["kind"]) == (task, "related")
            assert (await owner.post(f"{path}/{task_proposal['id']}/preflight")).json()[
                "result"
            ] == "ready"

            destination = await make_pbi("Destination")
            destination_spec = await owner.put(
                f"{tree}/pbis/{destination}/specification",
                json={
                    "kind": "specification",
                    "revision": 0,
                    "goal": "Ship",
                    "scope": "",
                    "rules": "",
                    "examples": "",
                    "questions": "",
                    "criteria": [],
                },
            )
            assert destination_spec.status_code == 200
            source_spec = (await owner.get(f"{tree}/pbis/{pbi}/specification")).json()
            moved = await owner.put(
                f"{tree}/move",
                json={
                    "kind": "task",
                    "id": task,
                    "source": {
                        "id": pbi,
                        "revision": source_spec["revision"],
                        "release_id": None,
                        "sprint_id": None,
                    },
                    "destination": {
                        "id": destination,
                        "revision": destination_spec.json()["revision"],
                        "release_id": None,
                        "sprint_id": None,
                    },
                    "criterion_ids": [],
                },
            )
            assert moved.status_code == 204, moved.text
            task_preview = f"{path}/{task_proposal['id']}/preflight"
            grant = provider.grant
            provider.grant = None
            assert (await owner.post(task_preview)).status_code == 404
            provider.grant = grant
            assert (await owner.post(task_preview)).json()["result"] == "stale"
            replacement = {**task_proposal, "id": str(uuid4())}
            destination_path = f"{tree}/pbis/{destination}/pull-request/intents"
            assert (await owner.post(destination_path, json=replacement)).status_code == 200
            target = {"kind": "task", "id": task}
            impact = await owner.post(f"{tree}/impact", json=target)
            assert impact.status_code == 200
            retired = await owner.put(
                f"{tree}/retire",
                json={"target": target, "version": impact.json()["version"], "state": "trashed"},
            )
            assert retired.status_code == 200
            assert (await owner.post(f"{destination_path}/{replacement['id']}/preflight")).json()[
                "result"
            ] == "stale"

            preview = f"{path}/{proposal['id']}/preflight"
            assert (await owner.post(preview)).json()["result"] == "ready"
            provider.head = "b" * 40
            assert (await owner.post(preview)).json()["result"] == "stale"
            assert (await owner.post(preview)).json()["result"] == "stale"
            canceled = await owner.post(f"{path}/{other_base['id']}/cancel")
            assert canceled.json()["state"] == "canceled"
            assert (await owner.post(f"{path}/{other_base['id']}/preflight")).json()[
                "result"
            ] == "canceled"

            provider.head = "a" * 40
            fresh = {**proposal, "id": str(uuid4())}
            rival = {**proposal, "id": str(uuid4())}
            outcomes = await asyncio.gather(
                owner.post(path, json=fresh), owner.post(path, json=rival)
            )
            assert sorted(response.status_code for response in outcomes) == [200, 409]
            fresh = fresh if outcomes[0].status_code == 200 else rival
            provider.head = None
            assert (await owner.post(f"{path}/{fresh['id']}/preflight")).json()[
                "result"
            ] == "unverified"
            provider.grant = None
            assert (await owner.post(f"{path}/{fresh['id']}/preflight")).status_code == 404

            provider.grant = Grant(account, UUID(workspace), UUID(product), "acme", "widget", 31)
            provider.head = "a" * 40
            retired_pbi = await make_pbi("Retired")
            retired_branch = f"{tree}/pbis/{retired_pbi}/branch"
            retired_path = f"{tree}/pbis/{retired_pbi}/pull-request/intents"
            assert (await owner.put(retired_branch, json=link)).status_code == 204
            retired_proposal = {**proposal, "id": str(uuid4()), "base_ref": "develop"}
            assert (await owner.post(retired_path, json=retired_proposal)).status_code == 200
            target = {"kind": "pbi", "id": retired_pbi}
            impact = await owner.post(f"{tree}/impact", json=target)
            assert impact.status_code == 200
            result = await owner.put(
                f"{tree}/retire",
                json={"target": target, "version": impact.json()["version"], "state": "trashed"},
            )
            assert result.status_code == 200
            retired_preview = f"{retired_path}/{retired_proposal['id']}/preflight"
            grant = provider.grant
            provider.grant = None
            assert (await owner.post(retired_preview)).status_code == 404
            provider.grant = grant
            assert (await owner.post(retired_preview)).json()["result"] == "stale"
            replacement = {**retired_proposal, "id": str(uuid4())}
            assert (await owner.post(path, json=replacement)).status_code == 200

    async def run() -> None:
        try:
            await verify()
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(run())
