"""Product role administration and decision boundaries against PostgreSQL."""

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from unittest.mock import patch
from uuid import UUID

import httpx
import pytest
from app.modules.authn.entities import Session
from app.modules.authn.secrets import FRESH_LIMIT, digest, now
from app.modules.authz.public import PermissionDenied
from app.modules.products.access import (
    AssessWork,
    Decision,
    Develop,
    require_decision,
)
from app.modules.products.contracts import ProductRole
from app.modules.products.entities import PinnedPolicy, PolicyChange, ProductGrantChange
from app.modules.products.exceptions import StartRequirementsMissing
from app.modules.products.tree.services import pin_for_start
from app.modules.workspaces.access import workspace_operation
from app.modules.workspaces.entities import Workspace
from app.modules.workspaces.public import WorkspaceOperation
from app.platform.config import settings
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

from .browser import (
    COOKIE,
    ORIGIN,
    Authenticator,
    _bootstrap,
    _clear_identity,
    _client,
    _enroll,
    _sign_in,
)
from .database import database, engine


@dataclass(frozen=True)
class Roles:
    """One authenticated pair with two products and no initial assignments."""

    owner: httpx.AsyncClient
    editor: httpx.AsyncClient
    owner_id: UUID
    token: str
    workspace: UUID
    account: UUID
    first: UUID
    second: UUID

    @property
    def root(self) -> str:
        """Scope requests to the enrolled workspace."""
        return f"/api/workspaces/{self.workspace}"

    @property
    def member(self) -> str:
        """Target the initially enrolled Editor."""
        return f"{self.root}/members/{self.account}"

    def roles(self, product: UUID) -> str:
        """Address the explicit assignment directory."""
        return f"{self.root}/products/{product}/roles"

    def grant(self, product: UUID, role: ProductRole) -> str:
        """Address a single grant for the target member."""
        return f"{self.roles(product)}/{self.account}/{role}"

    async def effective(self, product: UUID) -> list[str]:
        """Read current responsibilities through the member session."""
        response = await self.editor.get(self.roles(product) + "/me")
        assert response.status_code == 200
        return response.json()

    async def submit(self, product: UUID, decision: Decision, *, human: bool = True) -> None:
        """Resolve a fresh workspace operation for every attempted decision."""
        async with (
            database.sessions() as db,
            workspace_operation(
                db,
                self.editor.cookies.get(COOKIE),
                self.workspace,
                "edit_content",
            ) as access,
        ):
            await require_decision(WorkspaceOperation(db, access), product, decision, human=human)


async def _setup(owner: httpx.AsyncClient, editor: httpx.AsyncClient) -> Roles:
    _, owner_id, workspace, token = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"

    async def create(name: str) -> UUID:
        product = await owner.post(f"{root}/products", json={"name": name})
        assert product.status_code == 201
        return UUID(product.json()["id"])

    first, second = await create("First"), await create("Second")
    assert (await editor.get(f"{root}/products/{first}/roles")).status_code == 401
    invite = await owner.post(f"{root}/invitations", json={"role": "editor"})
    key = Authenticator()
    await _enroll(editor, invite.json()["token"], "Editor", key)
    assert (await _sign_in(editor, key)).status_code == 204
    account = UUID((await editor.get("/api/auth/session")).json()["account"]["id"])
    return Roles(owner, editor, owner_id, token, UUID(workspace), account, first, second)


async def _history() -> list[ProductGrantChange]:
    async with database.sessions() as db:
        return list(
            await db.scalars(select(ProductGrantChange).order_by(ProductGrantChange.changed_at))
        )


async def _direct_requests(r: Roles) -> None:
    developer = r.grant(r.first, "developer")
    other = (await r.owner.post("/api/workspaces/", json={"name": "Other"})).json()["id"]
    assert (await r.owner.put(developer.replace(str(r.workspace), other))).status_code == 404
    assert (
        await r.owner.put(developer.replace(str(r.account), str(UUID(int=0))))
    ).status_code == 404
    outside = await r.owner.post(f"/api/workspaces/{other}/products", json={"name": "Outside"})
    outside_roles = f"/api/workspaces/{other}/products/{outside.json()['id']}/roles"
    assert (await r.owner.put(f"{outside_roles}/{r.account}/developer")).status_code == 404
    assert (await r.owner.put(f"{r.roles(r.first)}/{r.account}/custom")).status_code == 422
    assert (await r.editor.put(developer)).status_code == 403
    assert (await r.editor.delete(developer)).status_code == 403
    assert (await r.editor.get(r.roles(r.first))).status_code == 403
    assert len((await r.owner.get(r.roles(r.first) + "/me")).json()) == 5
    assert await _history() == []


async def _decisions(r: Roles) -> None:
    reviewer = r.grant(r.first, "technical_reviewer")
    for url in (r.grant(r.first, "developer"), reviewer, r.grant(r.second, "verifier")):
        assert (await r.owner.put(url)).status_code == 204
    assert await r.effective(r.first) == ["developer", "technical_reviewer"]
    assert await r.effective(r.second) == ["verifier"]
    review = AssessWork("review", frozenset({r.account}))
    await r.submit(r.first, review)
    await r.submit(r.first, Develop())
    with pytest.raises(PermissionDenied):
        await r.submit(r.second, review)
    approval = AssessWork("accept_or_reject", review.implementers)
    assert (await r.owner.put(r.grant(r.second, "product_approver"))).status_code == 204
    await r.submit(r.second, approval)
    with pytest.raises(PermissionDenied):
        await r.submit(r.second, approval, human=False)
    assert (await r.editor.delete(reviewer)).status_code == 403
    assert (await r.owner.delete(reviewer)).status_code == 204
    with pytest.raises(PermissionDenied):
        await r.submit(r.first, review)
    assert await r.effective(r.first) == ["developer"]


async def _ownership(r: Roles) -> None:
    assert (await r.owner.patch(r.member, json={"role": "owner"})).status_code == 204
    assert len(await r.effective(r.first)) == 5
    assert (await r.owner.put(r.grant(r.first, "developer"))).status_code == 409
    people = frozenset({r.account})
    with pytest.raises(PermissionDenied):
        await r.submit(r.first, AssessWork("review", people, independent=True))
    assert (await r.owner.patch(r.member, json={"role": "editor"})).status_code == 204
    with pytest.raises(PermissionDenied):
        await r.submit(r.first, AssessWork("review", people))
    assert await r.effective(r.first) == []


async def _inactive_grants(r: Roles) -> None:
    developer = r.grant(r.first, "developer")
    assert (await r.owner.put(developer)).status_code == 204
    assert (await r.owner.patch(r.member, json={"role": "viewer"})).status_code == 204
    assert await r.effective(r.first) == []
    assert (await r.owner.put(r.grant(r.first, "verifier"))).status_code == 409
    assert (await r.owner.get(r.roles(r.first))).json() == [
        {"member_id": str(r.account), "role": "developer"}
    ]
    assert (await r.owner.delete(developer)).status_code == 204
    assert (await r.owner.patch(r.member, json={"role": "editor"})).status_code == 204
    assert await r.effective(r.first) == []
    assert [row.granted for row in await _history()] == [True, False]


async def _rejoin(r: Roles) -> None:
    for product in (r.first, r.second):
        assert (await r.owner.put(r.grant(product, "developer"))).status_code == 204
    assert (await r.owner.patch(r.member, json={"role": "viewer"})).status_code == 204
    assert (await r.owner.delete(r.member)).status_code == 204
    assert (await r.editor.get(r.roles(r.first) + "/me")).status_code == 404
    invite = await r.owner.post(f"{r.root}/invitations", json={"role": "editor"})
    assert (
        await r.editor.post("/api/workspaces/accept-invitation", json=invite.json())
    ).status_code == 204
    assert await r.effective(r.first) == []
    assert (await r.owner.get(r.roles(r.second))).json() == []
    assert {row.product_id for row in await _history()} == {r.first, r.second}


async def _retries(r: Roles) -> None:
    reviewer = r.grant(r.first, "technical_reviewer")
    for method in ("PUT", "PUT", "DELETE", "DELETE"):
        assert (await r.owner.request(method, reviewer)).status_code == 204
    history = await _history()
    assert [row.granted for row in history] == [True, False]
    for row in history:
        assert row.actor_id == r.owner_id
        assert row.member_id == r.account
        assert row.product_id == r.first
        assert row.workspace_id == r.workspace
        assert row.role == "technical_reviewer"


async def _expired_verification(r: Roles) -> None:
    developer = r.grant(r.first, "developer")
    assert (await r.owner.put(developer)).status_code == 204
    async with database.sessions.begin() as db:
        session = await db.get(Session, digest(r.token))
        assert session is not None
        session.verified_at = now() - FRESH_LIMIT
    for response in (
        await r.owner.put(r.grant(r.first, "verifier")),
        await r.owner.delete(developer),
    ):
        assert response.status_code == 403
        assert response.json()["code"] == "fresh_authentication_required"
    assert await r.effective(r.first) == ["developer"]
    assert [row.granted for row in await _history()] == [True]


async def _concurrent_changes(r: Roles) -> None:
    """Hold the workspace until both Owners are queued, then accept either serial order."""
    invite = await r.owner.post(f"{r.root}/invitations", json={"role": "owner"})
    async with _client() as other:
        key = Authenticator()
        await _enroll(other, invite.json()["token"], "Other", key)
        assert (await _sign_in(other, key)).status_code == 204
        other_id = UUID((await other.get("/api/auth/session")).json()["account"]["id"])
        url = r.grant(r.first, "developer")
        async with asyncio.TaskGroup() as tasks, database.sessions.begin() as db:
            await db.get(Workspace, r.workspace, with_for_update=True)
            grant = tasks.create_task(r.owner.put(url))
            revoke = tasks.create_task(other.delete(url))
            # The second waiter can be blocked by the first rather than the test session.
            queued = text("SELECT count(DISTINCT pid) = 2 FROM pg_locks WHERE NOT granted")
            async with asyncio.timeout(5):
                while not await db.scalar(queued):
                    assert not grant.done()
                    assert not revoke.done()
                    await asyncio.sleep(0.01)
        assert grant.result().status_code == revoke.result().status_code == 204
    # Transaction timestamps can precede the wait for the workspace lock.
    events = [(row.actor_id, row.granted) for row in await _history()]
    effective = await r.effective(r.first)
    if effective == ["developer"]:
        assert events == [(r.owner_id, True)]
    else:
        assert effective == []
        assert len(events) == 2
        assert set(events) == {(r.owner_id, True), (other_id, False)}


async def _invalid_storage(r: Roles) -> None:
    assert (await r.owner.put(r.grant(r.first, "developer"))).status_code == 204
    for table in ("product_grants", "product_grant_changes"):
        with pytest.raises(IntegrityError) as rejected:
            async with engine.begin() as connection:
                await connection.execute(text(f"UPDATE {table} SET role = 'custom'"))
        assert getattr(rejected.value.orig, "sqlstate", None) == "23514"


async def _failed_commit(r: Roles) -> None:
    """Force an audit conflict at commit after the grant write has flushed."""
    assert (await r.owner.put(r.grant(r.first, "developer"))).status_code == 204
    async with engine.begin() as connection:
        await connection.execute(
            text(
                "ALTER TABLE product_grant_changes ADD CONSTRAINT test_actor UNIQUE (actor_id) DEFERRABLE INITIALLY DEFERRED"
            )
        )
    try:
        response = await r.owner.put(r.grant(r.first, "verifier"))
        assert response.status_code == 409
        assert response.json()["code"] == "data_integrity"
        assert await r.effective(r.first) == ["developer"]
        assert [row.role for row in await _history()] == ["developer"]
    finally:
        async with engine.begin() as connection:
            await connection.execute(
                text("ALTER TABLE product_grant_changes DROP CONSTRAINT test_actor")
            )


async def _policy_draft(r: Roles, product: UUID) -> UUID:
    tree = f"{r.root}/products/{product}/tree"

    async def create(kind: str, **parents: str) -> str:
        response = await r.editor.post(
            tree, json={"kind": kind, "name": kind, "release_id": None, **parents}
        )
        assert response.status_code == 200, response.text
        return response.json()["id"]

    epic = await create("epic")
    feature = await create("feature", epic_id=epic)
    return UUID(await create("pbi", feature_id=feature))


async def _protect_started(r: Roles, tree: str, pbi: str, version: str) -> None:
    target = {"kind": "pbi", "id": pbi}
    latest = (await r.owner.post(tree + "/impact", json=target)).json()
    assert "started" in latest["blocked"]
    for token in (version, latest["version"]):
        request = {"target": target, "version": token, "state": "trashed"}
        assert (await r.owner.put(tree + "/retire", json=request)).status_code == 409
    assert (await r.owner.get(tree + "/recovery")).json() == []


async def _execution(r: Roles) -> None:
    pbi = await _policy_draft(r, r.first)
    path = f"{r.root}/products/{r.first}/tree/pbis/{pbi}"
    url = path + "/execution"
    assert (await r.owner.get(url.replace(str(r.first), str(r.second)))).status_code == 404
    ready = {"task_id": None, "version": 0, "spec_revision": 0, "action": "ready"}
    assert (await r.editor.post(url, json=ready)).status_code == 409
    assert (await r.owner.put(r.grant(r.first, "developer"))).status_code == 204
    results = await asyncio.gather(r.owner.post(url, json=ready), r.editor.post(url, json=ready))
    assert sorted(result.status_code for result in results) == [200, 409]
    assert (await r.owner.post(url, json=ready)).status_code == 409
    start = {**ready, "action": "start", "version": 1}
    assert (await r.owner.post(url, json=start)).status_code == 409
    assert (await r.owner.get(url)).json()["missing_for_start"] == ["criteria"]
    spec = path + "/specification"
    draft = {
        "kind": "specification",
        "revision": 0,
        "goal": "Review",
        "scope": "",
        "rules": "",
        "examples": "",
        "questions": "",
        "criteria": [{"id": None, "text": "Evidence"}],
    }
    saved = (await r.owner.put(spec, json=draft)).json()
    assert (await r.owner.post(url, json=start)).status_code == 409
    tree = path.split("/pbis/")[0]
    target = {"kind": "pbi", "id": str(pbi)}
    preview = (await r.owner.post(tree + "/impact", json=target)).json()
    assert preview["blocked"] is None
    started = (await r.owner.post(url, json={**start, "spec_revision": 1})).json()
    assert started["missing_for_start"] == []
    await _protect_started(r, tree, str(pbi), preview["version"])
    assert started["history"][1]["policy_revision"] == 0
    for revision in (1, 2):
        edit = {
            "kind": "task",
            "revision": revision,
            "id": None,
            "name": str(revision),
            "change": "Research",
            "limits": "",
            "criterion_ids": [saved["criteria"][0]["id"]],
        }
        tasks = (await r.owner.put(spec, json=edit)).json()["tasks"]
    view = (await r.owner.get(url)).json()
    assert view["parent"] == {"task_id": None, "stage": "in_progress", "actions": []}
    assert view["version"] == 2
    for task in tasks:
        for action in ("start", "submit_non_code", "complete"):
            command = {
                "version": view["version"],
                "spec_revision": 3,
                "task_id": task["id"],
                "action": action,
                "reason": "Report v2",
            }
            if action == "complete":
                assert (await r.editor.post(url, json=command)).status_code == 409
            response = await r.owner.post(url, json=command)
            assert response.status_code == 200, response.text
            view = response.json()
    assert view["parent"]["stage"] == "implemented"
    assert (
        await r.owner.put(spec, json={**edit, "revision": 3, "name": "Extra scope"})
    ).status_code == 409
    assert view["version"] == 8
    reviewed = (await r.owner.get(spec)).json()
    goal = {"kind": "goal", "revision": reviewed["revision"], "goal": "Change"}
    assert (await r.owner.put(spec, json=goal)).status_code == 409
    assert (await r.editor.get(spec + "/versions/3")).json() == reviewed
    assert len((await r.owner.get(spec + "/versions")).json()) == 3
    assert (await r.owner.get(spec)).json() == reviewed
    rename_url = f"{r.root}/products/{r.first}/tree/name"
    for target in (
        {"kind": "pbi", "id": str(pbi), "expected_name": "pbi"},
        {"kind": "task", "id": task["id"], "pbi_id": str(pbi), "expected_name": task["name"]},
    ):
        assert (
            await r.owner.put(rename_url, json={**target, "name": "Changed"})
        ).status_code == 409
    board = (await r.editor.get(f"{r.root}/products/{r.first}/tree")).json()
    assert board["pbis"][0]["stage"] == "implemented"
    assert [t["stage"] for t in board["tasks"]] == ["completed", "completed"]
    assert (
        await r.owner.post(url, json={**command, "action": "reopen", "version": 8})
    ).status_code == 200
    reloaded = (await r.editor.get(url)).json()
    assert reloaded["parent"]["stage"] == "in_progress"
    assert reloaded["history"][:-1] == view["history"]
    assert reloaded["history"][-1]["parent_before"] == "implemented"
    assert reloaded["history"][-1]["previous"] == "completed"
    board = (await r.editor.get(f"{r.root}/products/{r.first}/tree")).json()
    assert board["pbis"][0]["stage"] == "in_progress"
    assert [t["stage"] for t in board["tasks"]] == ["completed", "in_progress"]
    destination = await _policy_draft(r, r.first)
    for work in board["tasks"]:
        move = {
            "kind": "task",
            "id": work["id"],
            "source": {"id": str(pbi), "revision": 3, "release_id": None, "sprint_id": None},
            "destination": {
                "id": str(destination),
                "revision": 0,
                "release_id": None,
                "sprint_id": None,
            },
            "criterion_ids": [],
        }
        assert (
            await r.owner.put(f"{r.root}/products/{r.first}/tree/move", json=move)
        ).status_code == 409
    assert (await r.owner.get(spec)).json() == reviewed
    assert (
        await r.owner.put(spec, json={**edit, "revision": 3, "name": "Extra scope"})
    ).status_code == 200
    assert (await r.editor.get(spec + "/versions/3")).json() == reviewed
    assert len((await r.owner.get(spec + "/versions")).json()) == 4


async def _policy_requests(r: Roles) -> None:
    url = f"{r.root}/products/{r.first}/policy"
    original = (await r.editor.get(url)).json()
    assert original["revision"] == 0
    proposal = {
        "revision": 0,
        "rules": {**original["rules"], "review": "optional", "estimate": "before_planning"},
    }
    body = {**proposal, "reason": "Plan only estimated work"}
    assert (await r.editor.put(url, json=body)).status_code == 403
    assert (await r.editor.post(url + "/preview", json=proposal)).status_code == 403
    assert (await r.owner.put(url, json={**body, "reason": " "})).status_code == 422
    assert (await r.owner.put(url, json={**proposal, "affected": []})).status_code == 422
    assert (await r.owner.put(url, json=proposal)).status_code == 200
    assert (await r.owner.put(url, json=body)).status_code == 409
    assert (await r.editor.get(url)).json() == {**proposal, "revision": 1}
    other = f"{r.root}/products/{r.second}/policy"
    assert (await r.editor.get(other)).json() == original
    assert (await r.owner.get(url.replace(str(r.first), str(UUID(int=0))))).status_code == 404
    assert (await r.owner.patch(r.member, json={"role": "viewer"})).status_code == 204
    assert (await r.editor.get(url)).status_code == 200
    assert (await r.editor.put(url, json=body)).status_code == 403


async def _planning_policy(r: Roles) -> None:
    for product in (r.first, r.second):
        pbi = await _policy_draft(r, product)
        root = f"{r.root}/products/{product}"
        policy = (await r.owner.get(root + "/policy")).json()
        policy["rules"]["estimate"] = (
            "before_planning" if product == r.first else "before_execution"
        )
        assert (
            await r.owner.put(root + "/policy", json={**policy, "reason": "Estimate effort"})
        ).status_code == 200
        plan = (await r.editor.post(root + "/tree/sprints", json={"name": "Test"})).json()
        target = f"{root}/tree/pbis/{pbi}"
        add = {"sprint_id": plan["id"], "included": True}
        response = await r.editor.put(target + "/sprint", json=add)
        if product == r.second:
            assert response.status_code == 204
            continue
        assert response.status_code == 409
        assert response.json()["code"] == "estimate_required"
        snapshot = (await r.editor.get(root + "/tree")).json()
        assert snapshot["sprints"][0]["pbi_ids"] == []
        assert snapshot["pbis"][0]["estimate_rule"] == "before_planning"
        edit = {"expected_minutes": None, "estimate_minutes": 30}
        assert (await r.editor.put(target + "/estimate", json=edit)).status_code == 204
        assert (await r.editor.put(target + "/estimate", json=edit)).status_code == 409
        assert (await r.editor.put(target + "/sprint", json=add)).status_code == 204
        clear = {"expected_minutes": 30, "estimate_minutes": None}
        assert (await r.editor.put(target + "/estimate", json=clear)).status_code == 204
        destination = (await r.editor.post(root + "/tree/sprints", json={"name": "Later"})).json()
        transfer = {"source_id": plan["id"], "destination_id": destination["id"]}
        blocked = await r.editor.put(target + "/sprint/transfer", json=transfer)
        assert blocked.status_code == 409
        assert blocked.json()["code"] == "estimate_required"
        unchanged = (await r.editor.get(root + "/tree")).json()["sprints"]
        assert [row["id"] for row in unchanged if str(pbi) in row["pbi_ids"]] == [plan["id"]]
        assert (await r.editor.put(target + "/sprint", json=add)).status_code == 204
        assert (
            await r.editor.put(target + "/sprint", json={**add, "included": False})
        ).status_code == 204


async def _pin(r: Roles, pbi: UUID) -> int:
    async with (
        database.sessions() as db,
        workspace_operation(
            db, r.editor.cookies.get(COOKIE), r.workspace, "edit_content"
        ) as access,
    ):
        return await pin_for_start(WorkspaceOperation(db, access), r.first, pbi, human=True)


async def _rollout(r: Roles) -> None:
    pbi = await _policy_draft(r, r.first)
    url = f"{r.root}/products/{r.first}/policy"
    with pytest.raises(PermissionDenied):
        await _pin(r, pbi)
    assert (await r.owner.put(r.grant(r.first, "developer"))).status_code == 204
    with pytest.raises(StartRequirementsMissing):
        await _pin(r, pbi)
    original = (await r.owner.get(url)).json()
    initial = {**original["rules"], "criteria": "optional", "estimate": "before_execution"}
    body = {"revision": 0, "rules": initial, "reason": "Require estimates"}
    assert (await r.owner.put(url, json=body)).status_code == 200
    with pytest.raises(StartRequirementsMissing):
        await _pin(r, pbi)
    target = f"{r.root}/products/{r.first}/tree/pbis/{pbi}"
    assert (
        await r.editor.put(
            target + "/estimate", json={"expected_minutes": None, "estimate_minutes": 45}
        )
    ).status_code == 204
    assert await _pin(r, pbi) == 1
    reviewer = r.grant(r.first, "technical_reviewer")
    assert (await r.owner.put(reviewer)).status_code == 204
    review = AssessWork("review", frozenset({r.account}), pbi_id=pbi)
    await r.submit(r.first, review)
    new_rules = {**initial, "review": "optional", "estimate": "optional"}
    assert (
        await r.owner.put(url, json={**body, "revision": 1, "rules": new_rules})
    ).status_code == 200
    assert await _pin(r, pbi) == 1
    snapshot = (await r.editor.get(f"{r.root}/products/{r.first}/tree")).json()
    assert snapshot["pbis"][0]["estimate_rule"] == "before_execution"
    await r.submit(r.first, review)
    proposal = {"revision": 2, "rules": {**new_rules, "separation": "independent"}}
    assert (await r.owner.post(url + "/preview", json=proposal)).json() == [str(pbi)]
    change = {**proposal, "reason": "Second person needed", "affected": [str(pbi)]}
    assert (await r.owner.put(url, json={**change, "affected": []})).status_code == 409
    await r.submit(r.first, review)
    assert (await r.owner.put(url, json=change)).status_code == 200
    with pytest.raises(PermissionDenied):
        await r.submit(r.first, review)
    other = AssessWork("review", frozenset({r.owner_id}), pbi_id=pbi)
    await r.submit(r.first, other)
    assert (await r.owner.delete(reviewer)).status_code == 204
    with pytest.raises(PermissionDenied):
        await r.submit(r.first, other)
    async with database.sessions.begin() as db:
        pin = await db.get(PinnedPolicy, (r.first, pbi))
        assert pin is not None
        assert pin.rules == {**initial, "separation": "independent"}
        pin.finished = True
        row = await db.get(PolicyChange, (r.first, 3))
        assert row is not None
        assert row.actor_id == r.owner_id
        assert row.changed_at
        assert row.reason == change["reason"]
        assert row.affected == [pbi]
    assert (
        await r.owner.post(url + "/preview", json={"revision": 3, "rules": new_rules})
    ).json() == []


@pytest.mark.integration
@pytest.mark.parametrize(
    "scenario",
    [
        _execution,
        _policy_requests,
        _planning_policy,
        _rollout,
        _direct_requests,
        _decisions,
        _ownership,
        _inactive_grants,
        _rejoin,
        _retries,
        _expired_verification,
        _concurrent_changes,
        _invalid_storage,
        _failed_commit,
    ],
)
def test_product_roles(scenario: Callable[[Roles], Awaitable[None]]) -> None:
    """Isolate role scenarios in a clean disposable database."""

    async def verify() -> None:
        await _clear_identity()
        try:
            async with _client() as owner, _client() as editor:
                await scenario(await _setup(owner, editor))
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(verify())
