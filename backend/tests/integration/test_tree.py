"""Release-aware explorer, specification and planning behavior."""

import asyncio
import json
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx
import pytest
from app.modules.products.tree import acceptance, services
from app.modules.products.tree.exceptions import SprintConflict
from app.modules.products.tree.repositories import TreeReader, TreeWriter
from app.modules.products.tree.schemas import Draft, ReleaseCandidate, ReleaseReview, TreeSnapshot
from app.platform.config import settings
from sqlalchemy import text

from .browser import ORIGIN, Authenticator, _bootstrap, _clear_identity, _client, _enroll, _sign_in
from .database import engine


@dataclass(frozen=True)
class TreeClients:
    """Signed-in owner and collaborator used for authorization comparisons."""

    owner: httpx.AsyncClient
    collaborator: httpx.AsyncClient


@dataclass(frozen=True)
class SprintTargets:
    """The source, destination and foreign sprint IDs under test."""

    source: str
    destination: str
    foreign: str


@dataclass(frozen=True)
class RecoveryScope:
    """Workspace and product endpoints used during branch recovery."""

    root: str
    url: str


@dataclass(frozen=True)
class RetirementTargets:
    """The product and its two PBIs participating in retirement and undo."""

    first: str
    second: str
    product_id: str


async def _tree_flow(owner: httpx.AsyncClient, viewer: httpx.AsyncClient) -> None:
    _, _, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"

    async def create_tree(name: str) -> str:
        product = (await owner.post(f"{root}/products", json={"name": name})).json()
        return f"{root}/products/{product['id']}/tree"

    url = await create_tree("Kitchen")
    other = await create_tree("Office")
    assert (await viewer.get(url)).status_code == 401
    invite = await owner.post(f"{root}/invitations", json={"role": "viewer"})
    key = Authenticator()
    await _enroll(viewer, invite.json()["token"], "Viewer", key)
    assert (await _sign_in(viewer, key)).status_code == 204
    assert (await viewer.post(url, json={"kind": "icon", "icon": "chef"})).status_code == 403

    async def change(kind: str, **fields: str | None) -> str:
        response = await owner.post(url, json={"kind": kind, **fields})
        assert response.status_code == 200, response.text
        return response.json()["id"]

    await _inbox(owner, viewer, url, other)
    await change("icon", icon="chef")
    first = await change("release", name="v1")
    second = await change("release", name="v2")
    epic = await change("epic", name="Ordering", release_id=first)
    feature = await change("feature", name="Checkout", epic_id=epic, release_id=first)
    for _ in range(2):
        assert await change("plan_feature", feature_id=feature, release_id=second) == feature
    empty = (await viewer.get(url)).json()
    assert empty["icon"] == "chef"
    assert empty["pbis"] == []
    for collection in ("epics", "features"):
        (branch,) = empty[collection]
        assert sorted(branch["release_ids"]) == sorted([first, second])
    draft = await change("pbi", name="  Pay  ", feature_id=feature, release_id=None)
    await change("pbi", name="Ship", feature_id=feature, release_id=first)
    saved = (await owner.get(url)).json()
    assert saved["pbis"][0] == {
        "name": "Pay",
        "estimate_minutes": None,
        "estimate_rule": "optional",
        "stage": "draft",
        "id": draft,
        "priority": 1,
        "feature_id": feature,
        "release_id": None,
    }
    assert saved["pbis"][1]["release_id"] == first
    foreign = (await owner.post(other, json={"kind": "release", "name": "Private"})).json()["id"]
    for body in (
        {"kind": "pbi", "name": "Skip", "release_id": first},
        {"kind": "epic", "name": "Invalid", "feature_id": feature, "release_id": first},
        {"kind": "icon", "icon": "unknown"},
    ):
        assert (await owner.post(url, json=body)).status_code == 422
    for target, body in (
        (url, {"kind": "feature", "name": "Wrong", "epic_id": epic, "release_id": foreign}),
        (url, {"kind": "pbi", "name": "Wrong", "feature_id": epic, "release_id": first}),
        (other, {"kind": "plan_epic", "epic_id": epic, "release_id": foreign}),
        (other, {"kind": "pbi", "name": "Hidden", "feature_id": feature, "release_id": foreign}),
    ):
        assert (await owner.post(target, json=body)).status_code == 404
    assert (await viewer.get(url)).json() == saved
    assert (await owner.get(other)).json()["pbis"] == []
    await _descriptions(owner, viewer, url, other)
    clients = TreeClients(owner, viewer)
    await _discussion(clients, url, other, epic, feature)
    await _specification_flow(clients, url, other, draft, saved["pbis"][1]["id"])


async def _inbox(
    owner: httpx.AsyncClient, viewer: httpx.AsyncClient, tree: str, other: str
) -> None:
    url = tree + "/ideas"
    message = {"title": "  Repeat a previous order  "}
    assert (await viewer.post(url, json=message)).status_code == 403
    assert (await owner.post(url, json={"title": " "})).status_code == 422
    assert (await owner.post(url, json={**message, "sprint": "4"})).status_code == 422
    response = await owner.post(url, json=message)
    assert response.status_code == 201
    saved = response.json()
    assert saved["title"] == "Repeat a previous order"
    assert saved["revision"] == 1
    assert saved["author_id"] == saved["actor_id"]
    assert saved["context"] == ""
    assert saved["source"] == ""
    path = "/ideas/" + saved["id"]
    assert (await owner.get(other + path)).status_code == 404
    assert (await viewer.get(tree + path)).json() == [saved]
    assert (
        await viewer.put(
            tree + path + "/refinement",
            json={"kind": "new", "revision": 1, "feature_id": saved["id"]},
        )
    ).status_code == 403
    edit = {
        "kind": "edit",
        "revision": 1,
        "title": "Repeat lunch",
        "source": "Interview",
        "context": "Use yesterday's lunch",
    }
    assert (await viewer.put(tree + path, json=edit)).status_code == 403
    assert (await owner.put(other + path, json=edit)).status_code == 404
    assert (await owner.put(tree + path, json=edit)).status_code == 200
    assert (await owner.put(tree + path, json=edit)).status_code == 409
    snapshot = (await viewer.get(tree)).json()
    assert snapshot["ideas"][0]["title"] == edit["title"]
    assert snapshot["pbis"] == []
    assert snapshot["sprints"] == []
    assert (
        await owner.put(tree + path, json={"kind": "archive", "revision": 2})
    ).status_code == 200
    assert (await viewer.get(tree)).json()["ideas"] == []
    assert (await viewer.get(tree + path)).status_code == 404
    restore = {"kind": "restore", "revision": 3}
    assert (await viewer.put(tree + path, json=restore)).status_code == 403
    assert (await owner.put(tree + path, json={**edit, "revision": 3})).status_code == 409
    assert (await owner.put(tree + path, json=restore)).status_code == 200
    history = (await viewer.get(tree + path)).json()
    assert [row["action"] for row in history] == ["restore", "archive", "edit", "capture"]
    assert history[0]["source"] == "Interview"
    assert history[0]["context"] == edit["context"]
    assert history[-1] == saved


async def _objective(owner: httpx.AsyncClient, viewer: httpx.AsyncClient, url: str) -> None:
    endpoint = url + "/objective"
    expected = {"purpose": "Weekly meals", "objective": "objective"}
    value = {"purpose": "Lunch without queues", "objective": "Faster pickup"}
    body = {"expected": expected, "value": value}
    assert (await viewer.put(endpoint, json=body)).status_code == 403
    assert (
        await owner.put(endpoint, json={**body, "value": {"purpose": "Lunch"}})
    ).status_code == 422
    stale = {**expected, "purpose": None}
    assert (await owner.put(endpoint, json={**body, "expected": stale})).status_code == 409
    unchanged = (await viewer.get(url)).json()
    assert unchanged["objective"] == expected["objective"]
    assert (await owner.put(endpoint, json=body)).status_code == 204
    saved = (await viewer.get(url)).json()
    assert saved["purpose"] == value["purpose"]
    assert saved["objective"] == value["objective"]
    assert (
        await owner.put(endpoint, json={"expected": value, "value": expected})
    ).status_code == 204


async def _discussion(
    clients: TreeClients,
    url: str,
    other: str,
    epic: str,
    feature: str,
) -> None:
    owner, viewer = clients.owner, clients.collaborator
    endpoint = url + "/notes"
    question = {"kind": "epic", "id": epic, "text": "  How long can we hold a meal?  "}
    assert (await viewer.get(url)).json()["notes"] == []
    assert (await viewer.post(endpoint, json=question)).status_code == 403
    assert (await owner.post(other + "/notes", json=question)).status_code == 404
    assert (await owner.post(endpoint, json={**question, "text": " "})).status_code == 422
    assert (await owner.post(endpoint, json={**question, "id": feature})).status_code == 404
    assert (await owner.post(endpoint, json=question)).status_code == 204
    (note,) = (await viewer.get(url)).json()["notes"]
    assert note["text"] == question["text"].strip()
    assert note["epic_id"] == epic
    assert note["feature_id"] is None
    assert note["created_at"]
    assert note["actor_id"]
    assert note["resolved_at"] is None
    resolve = endpoint + "/" + note["id"] + "/resolution"
    assert (await viewer.put(resolve)).status_code == 403
    assert (await owner.put(other + "/notes/" + note["id"] + "/resolution")).status_code == 404
    assert (await owner.put(resolve)).status_code == 204
    assert (await owner.put(resolve)).status_code == 409
    decision = {"kind": "feature", "id": feature, "text": "Reserve at confirmation."}
    assert (await owner.post(endpoint, json=decision)).status_code == 204
    saved = (await viewer.get(url)).json()["notes"]
    assert len(saved) == 2
    assert saved[0]["feature_id"] == feature
    assert saved[0]["text"] == decision["text"]
    assert saved[1]["text"] == note["text"]
    assert saved[1]["resolved_by"] == note["actor_id"]
    assert saved[1]["resolved_at"] >= note["created_at"]


async def _descriptions(
    owner: httpx.AsyncClient, viewer: httpx.AsyncClient, url: str, other: str
) -> None:
    original = (await viewer.get(url)).json()
    path = url + "/description"
    product = url.split("/")[-2]
    epic = original["epics"][0]["id"]
    feature = original["features"][0]["id"]
    first = {
        "kind": "product",
        "id": product,
        "field": "purpose",
        "expected": None,
        "value": "Weekly meals",
    }
    assert (await viewer.put(path, json=first)).status_code == 403
    assert (await owner.put(other + "/description", json=first)).status_code == 404
    assert (await owner.put(path, json={**first, "field": "rules"})).status_code == 422
    assert (await owner.put(path, json=first)).status_code == 204
    assert (await owner.put(path, json={**first, "value": "Older purpose"})).status_code == 409
    for kind, key, field in [
        ("product", product, "objective"),
        ("epic", epic, "outcome"),
        ("feature", feature, "rules"),
    ]:
        body = {**first, "kind": kind, "id": key, "field": field, "value": "  " + field + "  "}
        assert (await owner.put(path, json=body)).status_code == 204
    result = (await viewer.get(url)).json()
    assert result["purpose"] == "Weekly meals"
    assert result["objective"] == "objective"
    assert result["epics"] == [{**original["epics"][0], "outcome": "outcome"}]
    assert result["features"] == [{**original["features"][0], "rules": "rules"}]
    await _objective(owner, viewer, url)
    assert result["pbis"] == original["pbis"]
    assert (
        await owner.put(path, json={**first, "expected": "Weekly meals", "value": None})
    ).status_code == 204
    assert (await viewer.get(url)).json()["purpose"] is None


async def _task_blocker(clients: TreeClients, tree: str, other: str, pbi: str, task: str) -> None:
    owner, viewer = clients.owner, clients.collaborator
    path = f"/pbis/{pbi}/tasks/{task}/blockers"
    note = {"text": "  Waiting for the kitchen  "}
    assert (await viewer.post(tree + path, json=note)).status_code == 403
    assert (await owner.post(other + path, json=note)).status_code == 404
    assert (await owner.post(tree + path, json={"text": "  "})).status_code == 422
    assert (await owner.post(tree + path, json=note)).status_code == 204
    (blocker,) = (await viewer.get(tree)).json()["blockers"]
    assert blocker["task_id"] == task
    assert blocker["text"] == note["text"].strip()
    assert blocker["actor_id"]
    assert blocker["created_at"]
    assert blocker["resolved_at"] is None
    resolution = path + "/" + blocker["id"] + "/resolution"
    result = {"text": "Received list"}
    assert (await viewer.put(tree + resolution, json=result)).status_code == 403
    assert (await owner.put(other + resolution, json=result)).status_code == 404
    assert (await owner.put(tree + resolution, json=result)).status_code == 204
    assert (await owner.put(tree + resolution, json=note)).status_code == 409
    (saved,) = (await viewer.get(tree)).json()["blockers"]
    assert saved["resolved_by"] == blocker["actor_id"]
    assert saved["resolved_at"]
    assert saved["resolution"] == result["text"]
    assert saved["text"] == blocker["text"]


async def _specification_flow(
    clients: TreeClients,
    tree: str,
    other: str,
    pbi: str,
    sibling: str,
) -> None:
    owner, viewer = clients.owner, clients.collaborator
    path = f"/pbis/{pbi}/specification"
    url = tree + path
    assert (await owner.get(other + path)).status_code == 404
    empty = (await viewer.get(url)).json()
    assert empty["revision"] == 0
    assert empty["tasks"] == []
    spec = {
        "kind": "specification",
        "revision": 0,
        "goal": "Prevent overselling",
        "scope": "",
        "rules": "One portion",
        "examples": "One success. One conflict.",
        "questions": "",
        "criteria": [
            {"id": None, "text": "Return success"},
            {"id": None, "text": "Return conflict"},
        ],
    }
    assert (await viewer.put(url, json=spec)).status_code == 403
    assert (await owner.put(other + path, json=spec)).status_code == 404
    assert (await owner.put(url, json={**spec, "status": "ready"})).status_code == 422
    saved = (await owner.put(url, json=spec)).json()
    assert saved["revision"] == 1
    assert saved["tasks"] == []
    assert saved["examples"] == spec["examples"]
    first, second = saved["criteria"]
    assert first["id"] != second["id"]
    task = {
        "kind": "task",
        "revision": 1,
        "id": None,
        "name": "Reserve",
        "change": "Reserve once",
        "limits": "No billing",
        "criterion_ids": [first["id"]],
    }
    assert (await viewer.put(url, json=task)).status_code == 403
    assert (
        await owner.put(f"{tree}/pbis/{sibling}/specification", json={**task, "revision": 0})
    ).status_code == 409
    created = (await owner.put(url, json=task)).json()
    task_id = created["tasks"][0]["id"]
    versions = url + "/versions"
    assert (await viewer.get(versions + "/1")).json() == saved
    assert (await owner.get(other + path + "/versions/1")).status_code == 404
    assert (await viewer.get(versions + "/3")).status_code == 404
    metadata = (await viewer.get(versions)).json()
    assert [v["revision"] for v in metadata] == [2, 1]
    assert metadata[0]["actor_id"]
    assert metadata[0]["saved_at"]
    await _task_blocker(clients, tree, other, pbi, task_id)
    assert (await owner.put(url, json=task)).status_code == 409
    assert (
        await owner.put(
            url, json={**task, "revision": 2, "name": "Reject", "criterion_ids": [second["id"]]}
        )
    ).status_code == 200
    assert (
        await owner.put(url, json={**task, "revision": 3, "id": task_id, "limits": "Keep receipts"})
    ).status_code == 200
    assert (
        await owner.put(
            url, json={**spec, "revision": 4, "criteria": [{**first, "text": "Rollback"}, first]}
        )
    ).status_code == 409
    assert (await viewer.get(url)).json()["criteria"] == [first, second]
    assert (
        await owner.put(
            url,
            json={
                **spec,
                "revision": 4,
                "criteria": [{**first, "text": "Return conflict"}, second],
            },
        )
    ).status_code == 200
    current = (await viewer.get(url)).json()
    assert current["revision"] == 5
    assert current["criteria"] == [{**first, "text": "Return conflict"}, second]
    tasks = {item["id"]: item for item in current["tasks"]}
    a = tasks.pop(task_id)
    (b,) = tasks.values()
    assert a["name"] == "Reserve"
    assert b["name"] == "Reject"
    assert a["limits"] == "Keep receipts"
    assert a["criterion_ids"] == [first["id"]]
    assert b["criterion_ids"] == [second["id"]]
    snapshot = (await viewer.get(tree)).json()
    assert {t["id"]: t["pbi_id"] for t in snapshot["tasks"]} == {task_id: pbi, b["id"]: pbi}
    assert snapshot["pbis"][0]["id"] == pbi
    assert snapshot["pbis"][0]["priority"] == 1
    rename = {
        "kind": "task",
        "id": task_id,
        "pbi_id": pbi,
        "expected_name": "Reserve",
        "name": "Hold",
    }
    assert (await owner.put(f"{tree}/name", json={**rename, "pbi_id": sibling})).status_code == 404
    assert (await owner.put(f"{tree}/name", json=rename)).status_code == 204
    updated = (await viewer.get(url)).json()
    assert updated["revision"] == 6
    assert {**a, "name": "Hold"} in updated["tasks"]
    # Simulate the current (pre-upgrade) baseline without attributable history.
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "DELETE FROM specification_versions WHERE revision=6 AND spec_id IN (SELECT id FROM pbi_specifications WHERE pbi_id=:pbi)"
            ),
            {"pbi": UUID(pbi)},
        )
    goal = {"kind": "goal", "revision": 6, "goal": "Reserve available portions only"}
    assert (await viewer.put(url, json=goal)).status_code == 403
    assert (await owner.put(other + path, json=goal)).status_code == 404
    assert (await owner.put(url, json={**goal, "criteria": []})).status_code == 422
    assert (await owner.put(url, json={**goal, "revision": 5})).status_code == 409
    assert (await owner.put(url, json=goal)).json() == {
        **updated,
        "goal": goal["goal"],
        "revision": 7,
    }
    assert (await owner.put(url, json={**goal, "goal": "Conflict"})).status_code == 409
    assert (await viewer.get(url)).json() == {**updated, "goal": goal["goal"], "revision": 7}
    assert (await viewer.get(versions + "/2")).json() == created
    assert (await viewer.get(versions + "/6")).json() == updated
    assert (await viewer.get(versions)).json()[1] == {
        "revision": 6,
        "actor_id": None,
        "saved_at": None,
    }
    assert len((await owner.get(versions)).json()) == 7
    await _rename(owner, viewer, tree, other)
    expected = [row["id"] for row in (await owner.get(url)).json()["tasks"]]
    request = {
        "kind": "task",
        "parent_id": pbi,
        "expected": expected,
        "visible": expected,
        "id": expected[1],
        "target_id": expected[0],
    }
    assert (await owner.put(f"{tree}/order", json=request)).status_code == 204
    assert [row["id"] for row in (await viewer.get(url)).json()["tasks"]] == expected[::-1]
    await _move_task(owner, viewer, tree, pbi, sibling)
    await _move_branches(owner, viewer, tree, other)
    await _duplicate(owner, viewer, tree, other, sibling)
    await _archive(owner, viewer, tree, other, sibling)
    await _trash(owner, viewer, tree)


async def _trash(owner: httpx.AsyncClient, viewer: httpx.AsyncClient, tree: str) -> None:
    before = (await owner.get(tree)).json()
    draft = next(p for p in before["pbis"] if p["name"] == "Collect")
    target = {"kind": "pbi", "id": draft["id"]}
    impact = (await owner.post(tree + "/impact", json=target)).json()
    assert impact["children"] == []
    assert impact["blocked"] is None
    request = {"target": target, "version": impact["version"], "state": "trashed"}
    url = tree + "/retire"
    assert (await viewer.put(url, json=request)).status_code == 403
    result = await owner.put(url, json=request)
    assert result.status_code == 200, result.text
    assert result.json()["state"] == "trashed"
    assert (await owner.put(url, json=request)).status_code == 404
    assert result.json() in (await owner.get(tree + "/recovery")).json()
    assert (await owner.get(tree)).json()["pbis"] == [p for p in before["pbis"] if p != draft]
    task = before["tasks"][0]
    target = {"kind": "task", "id": task["id"]}
    impact = (await owner.post(tree + "/impact", json=target)).json()
    assert impact["links"]
    request = {"target": target, "version": impact["version"], "state": "trashed"}
    assert (await owner.put(url, json=request)).status_code == 200
    spec = (await owner.get(f"{tree}/pbis/{task['pbi_id']}/specification")).json()
    assert spec["tasks"] == []
    assert spec["criteria"]
    past = f"{tree}/pbis/{task['pbi_id']}/specification/versions/{spec['revision'] - 1}"
    assert (await viewer.get(past)).json()["tasks"] == []
    # A PBI retirement must hide active tasks without adopting the earlier deletion.
    parent = task["pbi_id"]
    new_task = {
        "kind": "task",
        "id": None,
        "revision": spec["revision"],
        "name": "Further work",
        "change": "Verify",
        "limits": "",
        "criterion_ids": [],
    }
    assert (
        await owner.put(f"{tree}/pbis/{parent}/specification", json=new_task)
    ).status_code == 200
    target = {"kind": "pbi", "id": parent}
    impact = (await owner.post(tree + "/impact", json=target)).json()
    assert [c["name"] for c in impact["children"]] == ["Further work"]
    assert (
        await owner.put(
            url, json={"target": target, "version": impact["version"], "state": "archived"}
        )
    ).status_code == 200
    assert all(t["pbi_id"] != parent for t in (await viewer.get(tree)).json()["tasks"])
    assert (await viewer.get(past)).status_code == 404
    await _recover_tasks(owner, viewer, tree, parent, task["id"])


async def _recover_tasks(
    owner: httpx.AsyncClient, viewer: httpx.AsyncClient, tree: str, parent: str, task_id: str
) -> None:
    entries = (await owner.get(tree + "/recovery")).json()
    recovery = tree + "/recovery/"
    archive = next(row for row in entries if row["root"]["id"] == parent)
    assert (await viewer.put(recovery + archive["id"])).status_code == 403
    assert (await owner.put(recovery + archive["id"])).status_code == 204
    visible = (await owner.get(tree)).json()
    assert all(b["task_id"] != task_id for b in visible["blockers"])
    assert [t["name"] for t in visible["tasks"] if t["pbi_id"] == parent] == ["Further work"]
    retired_task = next(row for row in entries if row["root"]["id"] == task_id)
    assert (await owner.put(recovery + retired_task["id"])).status_code == 204
    restored = (await owner.get(f"{tree}/pbis/{parent}/specification")).json()
    assert any(b["task_id"] == task_id for b in (await viewer.get(tree)).json()["blockers"])
    versions = f"{tree}/pbis/{parent}/specification/versions/"
    assert (await viewer.get(versions + str(restored["revision"]))).json() == restored
    prior = (await viewer.get(versions + str(restored["revision"] - 1))).json()
    assert all(t["id"] != task_id for t in prior["tasks"])
    assert next(t for t in restored["tasks"] if t["id"] == task_id)["criterion_ids"]


async def _archive(
    owner: httpx.AsyncClient, viewer: httpx.AsyncClient, tree: str, other: str, pbi: str
) -> None:
    before = (await owner.get(tree)).json()
    branch = next(item["feature_id"] for item in before["pbis"] if item["id"] == pbi)
    target = {"kind": "feature", "id": branch}
    note = {**target, "text": "Check the original owner."}
    assert (await owner.post(tree + "/notes", json=note)).status_code == 204
    before = (await owner.get(tree)).json()
    assert before["notes"][0]["feature_id"] == branch
    assert (await viewer.post(f"{tree}/impact", json=target)).status_code == 403
    assert (await owner.post(f"{other}/impact", json=target)).status_code == 404
    assert (await viewer.get(f"{tree}/recovery")).status_code == 403
    impact = (await owner.post(f"{tree}/impact", json=target)).json()
    assert pbi in {item["id"] for item in impact["children"]}
    request = {"target": target, "version": impact["version"], "state": "archived"}
    url = f"{tree}/retire"
    assert (await viewer.put(url, json=request)).status_code == 403
    assert (await owner.put(url, json={**request, "version": "0" * 64})).status_code == 409
    assert (await owner.get(tree)).json() == before
    saved = await owner.put(url, json=request)
    assert saved.status_code == 200, saved.text
    assert (await owner.put(url, json=request)).status_code == 404
    active = (await viewer.get(tree)).json()
    assert branch not in {f["id"] for f in active["features"]}
    assert active["notes"] == [n for n in before["notes"] if n["feature_id"] != branch]
    assert all(event["pbi_id"] != pbi for event in active["activity"])
    assert (await owner.post(tree + "/notes", json=note)).status_code == 404
    assert (
        await owner.put(tree + "/notes/" + before["notes"][0]["id"] + "/resolution")
    ).status_code == 404
    assert pbi not in {item["id"] for item in active["pbis"]}
    assert pbi not in {task["pbi_id"] for task in active["tasks"]}
    assert all(pbi not in plan["pbi_ids"] for plan in active["sprints"])
    assert (await owner.get(f"{tree}/pbis/{pbi}/specification")).status_code == 404
    stale = {
        "kind": "feature",
        "id": branch,
        "expected_name": impact["root"]["name"],
        "name": "Hidden",
    }
    assert (await owner.put(f"{tree}/name", json=stale)).status_code == 404
    assert (await owner.get(f"{tree}/recovery")).json() == [saved.json()]
    assert saved.json()["state"] == "archived"
    assert (await owner.get(f"{other}/recovery")).json() == []


async def _duplicate(
    owner: httpx.AsyncClient, viewer: httpx.AsyncClient, tree: str, other: str, pbi: str
) -> None:
    url = f"{tree}/duplicate"
    original = (await viewer.get(tree)).json()
    feature = original["features"][0]
    command = {
        "id": feature["id"],
        "expected_name": feature["name"],
        "name": "New feature",
        "kind": "feature",
        "epic_id": feature["epic_id"],
    }
    assert (await viewer.post(url, json=command)).status_code == 403
    assert (await owner.post(f"{other}/duplicate", json=command)).status_code == 404
    assert (await owner.post(url, json={**command, "epic_id": pbi})).status_code == 404
    assert (await owner.post(url, json={**command, "expected_name": "Older"})).status_code == 409
    assert (await viewer.get(tree)).json() == original
    target = (await owner.post(url, json=command)).json()["id"]
    saved = (await viewer.get(tree)).json()
    assert {**feature, "id": target, "name": "New feature", "release_ids": []} in saved["features"]
    assert saved["pbis"] == original["pbis"]
    source = f"{tree}/pbis/{pbi}/specification"
    spec = (await viewer.get(source)).json()
    name = next(row["name"] for row in original["pbis"] if row["id"] == pbi)
    request = {
        "kind": "pbi",
        "id": pbi,
        "expected_name": name,
        "name": "Collect",
        "feature_id": target,
        "revision": spec["revision"],
    }
    assert (await owner.post(url, json={**request, "revision": 0})).status_code == 409
    assert (await viewer.get(tree)).json() == saved
    new = (await owner.post(url, json=request)).json()["id"]
    result = (await viewer.get(tree)).json()
    row = next(row for row in result["pbis"] if row["id"] == new)
    assert row["name"] == "Collect"
    assert row["feature_id"] == target
    assert row["stage"] == "draft"
    assert row["release_id"] is None
    assert row["estimate_minutes"] is None
    assert result["sprints"] == original["sprints"]
    copied = (await viewer.get(f"{tree}/pbis/{new}/specification")).json()
    assert copied["goal"] == spec["goal"]
    assert copied["tasks"] == []
    assert [c["text"] for c in copied["criteria"]] == [c["text"] for c in spec["criteria"]]
    assert copied["criteria"][0]["id"] != spec["criteria"][0]["id"]
    assert (await viewer.get(f"{tree}/pbis/{new}/execution")).json()["history"] == []
    assert (await viewer.get(source)).json() == spec
    task = spec["tasks"][0]
    copy_task = {
        "kind": "task",
        "id": task["id"],
        "pbi_id": pbi,
        "revision": spec["revision"],
        "name": "New step",
        "expected_name": task["name"],
    }
    step = (await owner.post(url, json=copy_task)).json()
    assert step["id"] != task["id"]
    assert (await owner.post(url, json=copy_task)).status_code == 409
    steps = (await viewer.get(source)).json()["tasks"]
    assert len(steps) == 2
    assert task in steps
    assert {**task, **step, "criterion_ids": []} in steps


async def _move_task(
    owner: httpx.AsyncClient, viewer: httpx.AsyncClient, tree: str, pbi: str, sibling: str
) -> None:
    url = f"{tree}/move"
    source = f"{tree}/pbis/{pbi}/specification"
    target = f"{tree}/pbis/{sibling}/specification"
    current = (await owner.get(source)).json()
    task = current["tasks"][0]
    new = {
        "kind": "specification",
        "revision": 0,
        "goal": "Ship",
        "scope": "",
        "rules": "",
        "examples": "",
        "questions": "",
        "criteria": [{"id": None, "text": "Deliver"}],
    }
    path = f"{tree}/pbis/{pbi}/tasks/{task['id']}/blockers"
    assert (await owner.post(path, json={"text": "Kitchen closed"})).status_code == 204
    dest = (await owner.put(target, json=new)).json()
    ship = (await owner.get(tree)).json()["pbis"][1]
    command = {
        "kind": "task",
        "id": task["id"],
        "source": {
            "id": pbi,
            "revision": current["revision"],
            "release_id": None,
            "sprint_id": None,
        },
        "destination": {
            "id": sibling,
            "revision": 1,
            "release_id": ship["release_id"],
            "sprint_id": None,
        },
        "criterion_ids": [dest["criteria"][0]["id"]],
    }
    assert (await viewer.put(url, json=command)).status_code == 403
    for invalid in [
        {"source": {**command["source"], "revision": 0}},
        {"destination": {**command["destination"], "revision": 0}},
        {"destination": {**command["destination"], "release_id": None}},
        {"destination": command["source"]},
        {"criterion_ids": task["criterion_ids"]},
    ]:
        assert (await owner.put(url, json={**command, **invalid})).status_code == 409
    assert (await owner.get(source)).json() == current
    assert (await owner.get(target)).json() == dest
    result = await owner.put(url, json=command)
    assert result.status_code == 204, result.text
    assert any(b["task_id"] == task["id"] for b in (await viewer.get(tree)).json()["blockers"])
    assert (await viewer.get(source)).json() == {
        **current,
        "revision": current["revision"] + 1,
        "tasks": current["tasks"][1:],
    }
    assert (await viewer.get(target)).json() == {
        **dest,
        "revision": 2,
        "tasks": [{**task, "criterion_ids": command["criterion_ids"]}],
    }
    assert (await owner.put(url, json=command)).status_code == 409
    token = result.headers["x-undo-id"]
    assert (await owner.post(f"{tree}/undo/{token}")).status_code == 204
    restored = (await owner.get(source)).json()
    assert restored["tasks"] == current["tasks"]
    previous = (await viewer.get(source + "/versions/" + str(current["revision"] + 1))).json()
    assert previous["tasks"] == current["tasks"][1:]
    assert (await viewer.get(source + "/versions/" + str(restored["revision"]))).json() == restored
    assert restored["revision"] == current["revision"] + 2
    replay = {
        **command,
        "source": {**command["source"], "revision": restored["revision"]},
        "destination": {**command["destination"], "revision": 3},
    }
    assert (await owner.put(url, json=replay)).status_code == 204


async def _move_branches(
    owner: httpx.AsyncClient, viewer: httpx.AsyncClient, tree: str, other: str
) -> None:
    url = f"{tree}/move"
    before = (await owner.get(tree)).json()
    feature = before["features"][0]
    epic = (
        await owner.post(tree, json={"kind": "epic", "name": "Other", "release_id": None})
    ).json()["id"]
    change = {
        "kind": "feature",
        "id": feature["id"],
        "source_id": feature["epic_id"],
        "destination_id": epic,
        "release_ids": feature["release_ids"],
    }
    assert (await viewer.put(url, json=change)).status_code == 403
    assert (await owner.put(f"{other}/move", json=change)).status_code == 404
    assert (
        await owner.put(url, json={**change, "destination_id": feature["id"]})
    ).status_code == 404
    assert (await owner.put(url, json={**change, "release_ids": []})).status_code == 409
    assert (await owner.put(url, json=change)).status_code == 204
    assert (await owner.put(url, json=change)).status_code == 409
    moved = (await viewer.get(tree)).json()
    assert moved["features"] == [{**feature, "epic_id": epic}]
    assert all(set(e["release_ids"]) == set(feature["release_ids"]) for e in moved["epics"])
    assert moved["pbis"] == before["pbis"]
    assert moved["tasks"] == before["tasks"]
    await _move_pbi(owner, tree)


async def _move_pbi(owner: httpx.AsyncClient, tree: str) -> None:
    data = (await owner.get(tree)).json()
    target = (
        await owner.post(
            tree,
            json={
                "kind": "feature",
                "name": "Cart",
                "epic_id": data["epics"][0]["id"],
                "release_id": None,
            },
        )
    ).json()["id"]
    item = data["pbis"][1]
    sprint = data["sprints"][0]["id"]
    assert (
        await owner.put(
            f"{tree}/pbis/{item['id']}/sprint", json={"sprint_id": sprint, "included": True}
        )
    ).is_success
    before = (await owner.get(tree)).json()
    change = {
        "kind": "pbi",
        "id": item["id"],
        "source_id": item["feature_id"],
        "destination_id": target,
        "release_id": item["release_id"],
        "sprint_id": sprint,
    }
    assert (await owner.put(f"{tree}/move", json={**change, "sprint_id": None})).status_code == 409
    response = await owner.put(f"{tree}/move", json=change)
    assert response.status_code == 204
    moved = (await owner.get(tree)).json()
    assert moved["pbis"] == [before["pbis"][0], {**item, "feature_id": target}]
    assert moved["tasks"] == before["tasks"]
    assert moved["sprints"] == before["sprints"]
    assert next(f for f in moved["features"] if f["id"] == target)["release_ids"] == [
        item["release_id"]
    ]
    token = response.headers["x-undo-id"]
    assert (await owner.post(f"{tree}/undo/{token}")).status_code == 204
    assert (await owner.get(tree)).json()["pbis"] == before["pbis"]
    # Continue the branch scenario with both features populated.
    assert (await owner.put(f"{tree}/move", json=change)).status_code == 204


async def _rename(
    owner: httpx.AsyncClient, viewer: httpx.AsyncClient, tree: str, other: str
) -> None:
    url = f"{tree}/name"
    product = tree.split("/")[-2]
    body = {"kind": "product", "id": product, "expected_name": "Kitchen", "name": "Dining"}
    assert (await viewer.put(url, json=body)).status_code == 403
    assert (await owner.put(f"{other}/name", json=body)).status_code == 404
    assert (await owner.put(url, json={**body, "name": "  "})).status_code == 422
    assert (await owner.put(url, json={**body, "name": "office"})).status_code == 409
    assert (await owner.put(url, json=body)).status_code == 204
    assert (await viewer.get(tree.removesuffix("/tree"))).json()["name"] == "Dining"
    for name in ("One", "Two"):
        await owner.post(f"{tree}/sprints", json={"name": name})
    before = (await owner.get(tree)).json()
    for kind in ("epic", "feature", "release", "pbi", "sprint"):
        group = kind + "s"
        item = before[group][0]
        change = {"kind": kind, "id": item["id"], "expected_name": item["name"], "name": "  New  "}
        if kind == "sprint":
            assert (
                await owner.put(url, json={**change, "name": before[group][1]["name"]})
            ).status_code == 409
        assert (await owner.put(f"{other}/name", json=change)).status_code == 404
        assert (await owner.put(url, json=change)).status_code == 204
        assert (await owner.put(url, json=change)).status_code == 409
        after = (await viewer.get(tree)).json()
        assert {**item, "name": "New"} in after[group]


async def _release_plan(
    owner: httpx.AsyncClient, viewer: httpx.AsyncClient, url: str, first: str, foreign: str
) -> None:
    endpoint = url + "/releases/"
    before = (await owner.get(url)).json()
    original = before["releases"][0]
    assert original["promise"] is None
    assert original["target_date"] is None
    edit = {"version": 0, "promise": "Ship checkout", "target_date": "2026-12-23"}
    assert (await viewer.put(endpoint + first, json=edit)).status_code == 403
    assert (await owner.put(endpoint + foreign, json=edit)).status_code == 404
    assert (
        await owner.put(endpoint + first, json={**edit, "target_date": "2026-02-29"})
    ).status_code == 422
    assert (await owner.put(endpoint + first, json=edit)).status_code == 204
    assert (await owner.put(endpoint + first, json=edit)).status_code == 409
    updated = (await viewer.get(url)).json()
    assert updated == {
        **before,
        "releases": [{**original, **edit, "version": 1}, *before["releases"][1:]],
    }
    clear = {"version": 1, "promise": None, "target_date": None}
    assert (await owner.put(endpoint + first, json=clear)).status_code == 204
    assert (await owner.get(url)).json()["releases"][0] == {**original, "version": 2}


async def _assignment_flow(owner: httpx.AsyncClient, viewer: httpx.AsyncClient) -> None:
    _, _, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"

    async def tree(name: str) -> str:
        product = (await owner.post(f"{root}/products", json={"name": name})).json()
        return f"{root}/products/{product['id']}/tree"

    url = await tree("Shop")
    other = await tree("Office")

    async def create(kind: str, name: str, **fields: str) -> str:
        response = await owner.post(url, json={"kind": kind, "name": name, **fields})
        assert response.status_code == 200, response.text
        return response.json()["id"]

    first = await create("release", "v1")
    second = await create("release", "v2")
    foreign = (await owner.post(other, json={"kind": "release", "name": "Elsewhere"})).json()["id"]
    epic = await create("epic", "Orders", release_id=first)
    feature = await create("feature", "Checkout", release_id=first, epic_id=epic)
    ids = [
        await create("pbi", name, feature_id=feature, release_id=first) for name in ("A", "B", "C")
    ]
    target = f"{url}/pbis/{ids[2]}/release"
    move = {"expected_release_id": first, "release_id": second}
    invite = await owner.post(f"{root}/invitations", json={"role": "viewer"})
    key = Authenticator()
    await _enroll(viewer, invite.json()["token"], "Viewer", key)
    assert (await _sign_in(viewer, key)).status_code == 204
    await _release_plan(owner, viewer, url, first, foreign)
    before = (await owner.get(url)).json()
    assert (await viewer.put(target, json=move)).status_code == 403
    assert (await owner.put(target, json={"release_id": second})).status_code == 422
    assert (await owner.put(target, json={**move, "release_id": foreign})).status_code == 404
    assert (await owner.put(f"{other}/pbis/{ids[2]}/release", json=move)).status_code == 404
    assert (await owner.get(url)).json() == before

    assert (await owner.put(target, json=move)).status_code == 204
    moved = (await viewer.get(url)).json()
    assert moved["pbis"] == [*before["pbis"][:2], {**before["pbis"][2], "release_id": second}]
    for collection in ("epics", "features"):
        assert set(moved[collection][0]["release_ids"]) == {first, second}
    stale = await owner.put(target, json={**move, "release_id": None})
    assert stale.status_code == 409
    assert stale.json()["code"] == "assignment_changed"
    assert (await owner.get(url)).json() == moved
    for previous, destination in ((second, second), (second, None), (None, first)):
        response = await owner.put(
            target, json={"expected_release_id": previous, "release_id": destination}
        )
        assert response.status_code == 204
        assert (await owner.get(url)).json()["pbis"][2]["release_id"] == destination

    async with engine.connect() as connection:
        history = await connection.execute(
            text(
                "SELECT pbi_id, previous_release_id, release_id FROM pbi_release_changes ORDER BY id"
            )
        )
        item = UUID(ids[2])
        assert history.all() == [
            (item, UUID(first), UUID(second)),
            (item, UUID(second), None),
            (item, None, UUID(first)),
        ]

    destination = await create("feature", "Reservation", release_id=first, epic_id=epic)
    move_before_acceptance = await owner.put(
        f"{url}/move",
        json={
            "kind": "pbi",
            "id": ids[0],
            "source_id": feature,
            "destination_id": destination,
            "release_id": first,
            "sprint_id": None,
        },
    )
    token = move_before_acceptance.headers["x-undo-id"]
    await _acceptance_flow(owner, viewer, url, first, ids[0])
    reverse = await owner.post(f"{url}/undo/{token}")
    assert reverse.status_code == 409
    assert reverse.json()["code"] == "release_blocked"
    assert (await owner.get(url)).json()["pbis"][0]["feature_id"] == destination


async def _acceptance_flow(
    owner: httpx.AsyncClient, viewer: httpx.AsyncClient, url: str, first: str, pbi: str
) -> None:
    endpoint = f"{url}/releases/{first}/acceptance"
    assert (await owner.get(endpoint)).json() == {"review": None, "accepted": None}

    async def verified(_tree: TreeReader, scope: ReleaseCandidate) -> acceptance.Verified:
        review = ReleaseReview(candidate=scope, policy_revision=0, evidence_id=UUID(first))
        return acceptance.Verified(review, frozenset())

    with patch.object(acceptance, "verified", verified):
        review = (await owner.get(endpoint)).json()["review"]
        assert review["candidate"]["items"][0]["revision"] == 0
        assert (await viewer.get(endpoint)).json()["review"] is None
        assert (await viewer.post(endpoint, json=review)).status_code == 403
    assert (await owner.post(endpoint, json=review)).status_code == 409
    with patch.object(acceptance, "verified", verified):
        stale = {**review, "policy_revision": 1}
        assert (await owner.post(endpoint, json=stale)).status_code == 409
        stale_scope = {**review, "candidate": {**review["candidate"], "items": []}}
        assert (await owner.post(endpoint, json=stale_scope)).status_code == 409
        assert (await owner.post(endpoint, json=review)).status_code == 204
        assert (await owner.post(endpoint, json=review)).status_code == 409
    accepted = (await viewer.get(endpoint)).json()["accepted"]
    assert accepted["candidate"] == review["candidate"]
    assert accepted["owners"] == [accepted["actor_id"]]
    change = {"expected_release_id": first, "release_id": None}
    response = await owner.put(f"{url}/pbis/{pbi}/release", json=change)
    assert response.status_code == 409
    assert response.json()["code"] == "release_blocked"
    snapshot = (await owner.get(url)).json()
    assert snapshot["releases"][0]["accepted"] == accepted
    assert snapshot["pbis"][0]["release_id"] == first
    await _publication_flow(viewer, url, first, accepted)


async def _publication_flow(
    viewer: httpx.AsyncClient, url: str, first: str, accepted: dict[str, object]
) -> None:
    """Only the disposable database supplies trusted provider records."""

    def event(sequence: int, state: str) -> dict[str, object]:
        return {
            "event_id": str(uuid4()),
            "sequence": sequence,
            "state": state,
            "occurred_at": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
            "source": "Test provider",
        }

    async def read(
        scope: dict[str, object], events: list[dict[str, object]]
    ) -> list[dict[str, object]]:
        async with engine.begin() as conn:
            await conn.execute(
                text("UPDATE releases SET publication_record = :history WHERE id = :id"),
                {"history": json.dumps({"acceptance": scope, "events": events}), "id": UUID(first)},
            )
        release = (await viewer.get(url)).json()["releases"][0]
        assert release["accepted"] == accepted
        return release["publication"]

    waiting = event(1, "awaiting")
    failed = event(2, "failed")
    published = event(3, "confirmed")
    assert await read({**accepted, "policy_revision": 99}, [published]) == []
    assert await read(accepted, [failed, {**failed, "state": "confirmed"}]) == []
    assert await read(accepted, [{**published, "occurred_at": "2000-01-01T00:00:00Z"}]) == []
    assert await read(accepted, [failed, waiting, failed]) == [waiting, failed]
    assert await read(accepted, [published, failed, published, waiting, event(4, "failed")]) == [
        waiting,
        failed,
        published,
    ]
    assert (
        await viewer.post(f"{url}/releases/{first}/publication", json=published)
    ).status_code == 404


async def _sprint_flow(owner: httpx.AsyncClient, viewer: httpx.AsyncClient) -> None:
    _, _, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"

    async def product(name: str) -> str:
        result = await owner.post(f"{root}/products", json={"name": name})
        return f"{root}/products/{result.json()['id']}"

    url = await product("Shop")
    other = await product("Office")
    tree = f"{url}/tree"
    endpoint = f"{tree}/sprints"

    async def create(kind: str, name: str, **fields: str | None) -> str:
        result = await owner.post(tree, json={"kind": kind, "name": name, **fields})
        assert result.status_code == 200, result.text
        return result.json()["id"]

    async def work(name: str) -> str:
        release = await create("release", name)
        epic = await create("epic", name, release_id=release)
        feature = await create("feature", "Checkout", epic_id=epic, release_id=release)
        return await create("pbi", name, feature_id=feature, release_id=release)

    a = await work("Orders")
    b = await work("Payments")
    detail = f"{tree}/pbis/{a}/specification"
    spec = {
        "kind": "specification",
        "revision": 0,
        "goal": "Reserve stock",
        "scope": "",
        "rules": "",
        "examples": "",
        "questions": "",
        "criteria": [{"id": None, "text": "Hold one portion"}],
    }
    criterion = (await owner.put(detail, json=spec)).json()["criteria"][0]
    task = {
        "kind": "task",
        "id": None,
        "revision": 1,
        "name": "Reserve",
        "change": "Hold one portion",
        "limits": "No billing",
        "criterion_ids": [criterion["id"]],
    }
    saved = (await owner.put(detail, json=task)).json()
    assert saved["tasks"][0]["change"] == task["change"]
    before = (await owner.get(tree)).json()
    assert before["sprints"] == []
    sprint = (await owner.post(endpoint, json={"name": " First "})).json()
    second = (await owner.post(endpoint, json={"name": "Second"})).json()
    assert sprint["name"] == "First"
    precheck = await owner.post(endpoint, json={"name": "first"})
    assert precheck.status_code == 409
    # Force the actual PostgreSQL index to reject a normalized duplicate.
    with patch(
        "app.modules.products.tree.repositories.TreeReader.sprint_name_taken", return_value=False
    ):
        rejected = await owner.post(endpoint, json={"name": "  FIRST "})
    assert rejected.status_code == 409
    assert rejected.json()["code"] == precheck.json()["code"] == "sprint_name_taken"
    assert "uq_sprints" not in rejected.text
    assert (await owner.get(tree)).json()["sprints"] == [
        {**sprint, "pbi_ids": []},
        {**second, "pbi_ids": []},
    ]
    invite = await owner.post(f"{root}/invitations", json={"role": "viewer"})
    key = Authenticator()
    await _enroll(viewer, invite.json()["token"], "Viewer", key)
    assert (await _sign_in(viewer, key)).status_code == 204
    assert (await viewer.post(endpoint, json={"name": "Private"})).status_code == 403

    path = f"/pbis/{a}/sprint"
    add = {"sprint_id": sprint["id"], "included": True}
    other_add = {"sprint_id": second["id"], "included": True}
    assert (await viewer.put(tree + path, json=add)).status_code == 403
    assert (await owner.put(other + "/tree" + path, json=add)).status_code == 404
    foreign = (await owner.post(other + "/tree/sprints", json={"name": "Private"})).json()
    assert (
        await owner.put(tree + path, json={**add, "sprint_id": foreign["id"]})
    ).status_code == 404
    for pbi in (a, b, a):
        assert (await owner.put(f"{tree}/pbis/{pbi}/sprint", json=add)).status_code == 204
    assert (await owner.put(tree + path, json=other_add)).status_code == 409
    planned = (await viewer.get(tree)).json()
    assert sorted(planned["sprints"][0]["pbi_ids"]) == sorted([a, b])
    assert planned["pbis"] == before["pbis"]
    remove = {**add, "included": False}
    assert (await viewer.put(tree + path, json=remove)).status_code == 403
    for _ in range(2):
        assert (await owner.put(tree + path, json=remove)).status_code == 204
    assert (await owner.put(tree + path, json=other_add)).status_code == 204
    assert (await owner.put(tree + path, json=remove)).status_code == 409
    after = (await owner.get(tree)).json()
    assert after["sprints"] == [{**sprint, "pbi_ids": [b]}, {**second, "pbi_ids": [a]}]
    assert after["pbis"] == before["pbis"]
    assert after["tasks"] == before["tasks"]
    assert (await viewer.get(detail)).json() == saved
    release = before["pbis"][0]["release_id"]
    assert (
        await owner.put(
            f"{tree}/pbis/{a}/release", json={"expected_release_id": release, "release_id": None}
        )
    ).status_code == 204
    assert (await owner.get(tree)).json()["sprints"] == after["sprints"]
    await _transfer_checks(
        TreeClients(owner, viewer),
        tree,
        a,
        SprintTargets(second["id"], sprint["id"], foreign["id"]),
    )

    await _sprint_lifecycle(
        TreeClients(owner, viewer), tree, sprint["id"], second["id"], foreign["id"]
    )

    await _restore_closed_work(owner, tree, await work("Reschedule"))


async def _restore_closed_work(owner: httpx.AsyncClient, tree: str, pbi: str) -> None:
    endpoint = tree + "/sprints"
    closed = (await owner.post(endpoint, json={"name": "Interrupted"})).json()["id"]
    live = (await owner.post(endpoint, json={"name": "Future"})).json()["id"]
    path = f"{tree}/pbis/{pbi}"
    add = {"sprint_id": closed, "included": True}
    assert (await owner.put(path + "/sprint", json=add)).status_code == 204
    start = {"kind": "start", "version": 0}
    assert (await owner.put(f"{endpoint}/{closed}", json=start)).status_code == 204
    change = {"task_id": None, "spec_revision": 0, "reason": "Plan changed"}
    for index, action in enumerate(("ready", "cancel")):
        assert (
            await owner.post(
                path + "/execution", json={**change, "action": action, "version": index}
            )
        ).status_code == 200
    snapshot = TreeSnapshot.model_validate((await owner.get(tree)).json())
    items = _expected_outcomes(snapshot, closed)
    assert items[0]["stage"] == "cancelled"
    body = {
        "kind": "close",
        "version": 1,
        "destination_id": None,
        "destination_version": None,
        "items": items,
    }
    assert (await owner.put(f"{endpoint}/{closed}", json=body)).status_code == 204
    restore = {**change, "action": "restore", "version": 2}
    assert (await owner.post(path + "/execution", json=restore)).status_code == 200
    assert (await owner.put(path + "/sprint", json={**add, "sprint_id": live})).status_code == 204
    plans = (await owner.get(tree)).json()["sprints"]
    history = next(s for s in plans if s["id"] == closed)
    assert history["closure"]["items"] == items
    assert history["pbi_ids"] == []
    assert next(s for s in plans if s["id"] == live)["pbi_ids"] == [pbi]


async def _sprint_lifecycle(
    clients: TreeClients,
    tree: str,
    first: str,
    second: str,
    foreign: str,
) -> None:
    owner, viewer = clients.owner, clients.collaborator
    before = (await owner.get(tree)).json()["sprints"]
    assert all(
        plan["state"] == "planned"
        and plan["start_date"] is None
        and plan["capacity_minutes"] is None
        for plan in before
    )
    endpoint = tree + "/sprints/"
    path = endpoint + first
    edit = {
        "kind": "edit",
        "version": 0,
        "goal": "One pickup",
        "capacity_minutes": 1,
        "start_date": "2026-12-10",
        "end_date": "2026-12-22",
    }
    assert (await viewer.put(path, json=edit)).status_code == 403
    assert (await owner.put(endpoint + foreign, json=edit)).status_code == 404
    for changes in (
        {"capacity_minutes": -1},
        {"end_date": "2026-12-09"},
        {"start_date": "2026-02-29"},
    ):
        assert (await owner.put(path, json={**edit, **changes})).status_code == 422
    assert (await owner.put(path, json=edit)).status_code == 204
    assert (await owner.put(path, json=edit)).status_code == 409
    start = {"kind": "start", "version": 1}
    assert (await viewer.put(path, json=start)).status_code == 403
    async with _client() as rival:
        rival.cookies.update(owner.cookies)
        responses = await asyncio.gather(
            owner.put(path, json=start),
            rival.put(endpoint + second, json={"kind": "start", "version": 0}),
        )
    assert sorted(response.status_code for response in responses) == [204, 409]
    plans = (await viewer.get(tree)).json()["sprints"]
    assert sum(plan["state"] == "active" for plan in plans) == 1
    assert [plan["pbi_ids"] for plan in plans] == [plan["pbi_ids"] for plan in before]
    assert plans[0]["capacity_minutes"] == 1
    assert plans[0]["goal"] == "One pickup"
    assert plans[0]["end_date"] == "2026-12-22"
    active = next(plan for plan in plans if plan["state"] == "active")
    impact = (
        await owner.post(tree + "/impact", json={"kind": "sprint", "id": active["id"]})
    ).json()
    assert impact["blocked"] == "Close the active sprint first."
    await _close_sprint(owner, viewer, tree, active["id"])


def _expected_outcomes(snapshot: TreeSnapshot, identifier: str) -> list[dict[str, object]]:
    members = next(plan.pbi_ids for plan in snapshot.sprints if str(plan.id) == identifier)
    fields = {"id", "name", "stage", "estimate_minutes", "release_id"}
    return [p.model_dump(mode="json", include=fields) for p in snapshot.pbis if p.id in members]


async def _close_sprint(
    owner: httpx.AsyncClient, viewer: httpx.AsyncClient, tree: str, identifier: str
) -> None:
    before = (await owner.get(tree)).json()
    active = next(p for p in before["sprints"] if p["id"] == identifier)
    destination = next(p for p in before["sprints"] if p["state"] == "planned")
    path = tree + "/sprints/" + identifier
    items = _expected_outcomes(TreeSnapshot.model_validate(before), identifier)
    request = {
        "kind": "close",
        "version": active["version"],
        "destination_id": destination["id"],
        "destination_version": destination["version"],
        "items": items,
    }
    assert (await viewer.put(path, json=request)).status_code == 403
    for changes in (
        {"destination_id": identifier},
        {"destination_version": 99},
        {
            "items": [
                *items,
                {
                    "id": identifier,
                    "name": "Stale",
                    "stage": "ready",
                    "estimate_minutes": None,
                    "release_id": None,
                },
            ]
        },
    ):
        assert (await owner.put(path, json={**request, **changes})).status_code == 409
    assert (await viewer.get(tree)).json() == before
    assert (await owner.put(path, json=request)).status_code == 204
    assert (await owner.put(path, json=request)).status_code == 409
    after = (await viewer.get(tree)).json()
    assert after["pbis"] == before["pbis"]
    closed = next(p for p in after["sprints"] if p["id"] == identifier)
    assert closed["state"] == "closed"
    assert closed["closure"]["items"] == items
    assert closed["closure"]["destination_name"] == destination["name"]
    assert closed["pbi_ids"] == []
    planned = next(p for p in after["sprints"] if p["id"] == destination["id"])
    assert sorted(planned["pbi_ids"]) == sorted(destination["pbi_ids"] + active["pbi_ids"])
    add = {"sprint_id": identifier, "included": True}
    assert (
        await owner.put(f"{tree}/pbis/{before['pbis'][0]['id']}/sprint", json=add)
    ).status_code == 409
    await _close_to_backlog(owner, viewer, tree, destination["id"])


async def _close_to_backlog(
    owner: httpx.AsyncClient, viewer: httpx.AsyncClient, tree: str, identifier: str
) -> None:
    before = (await owner.get(tree)).json()
    planned = next(p for p in before["sprints"] if p["id"] == identifier)
    closed = next(p for p in before["sprints"] if p["state"] == "closed")
    second = tree + "/sprints/" + identifier
    assert (
        await owner.put(second, json={"kind": "start", "version": planned["version"]})
    ).status_code == 204
    remaining = _expected_outcomes(TreeSnapshot.model_validate(before), identifier)
    backlog = {
        "kind": "close",
        "items": remaining,
        "version": planned["version"] + 1,
        "destination_id": None,
        "destination_version": None,
    }
    assert (await owner.put(second, json=backlog)).status_code == 204
    final = (await viewer.get(tree)).json()
    assert final["pbis"] == before["pbis"]
    assert all(not plan["pbi_ids"] for plan in final["sprints"] if plan["state"] == "closed")
    assert closed in final["sprints"]


async def _transfer_checks(
    clients: TreeClients,
    tree: str,
    pbi: str,
    targets: SprintTargets,
) -> None:
    owner, viewer = clients.owner, clients.collaborator
    source, destination, foreign = targets.source, targets.destination, targets.foreign
    path = f"{tree}/pbis/{pbi}/sprint/transfer"
    move = {"source_id": source, "destination_id": destination}
    assert (await viewer.put(path, json=move)).status_code == 403
    for field in move:
        assert (await owner.put(path, json={**move, field: foreign})).status_code == 404
    assert (await owner.put(path, json={**move, "destination_id": source})).status_code == 422
    third = (await owner.post(tree + "/sprints", json={"name": "Third"})).json()["id"]
    before = (await owner.get(tree)).json()
    detail = f"{tree}/pbis/{pbi}/specification"
    specification = (await owner.get(detail)).json()
    transfer = services.transfer_sprint

    async def interrupt(writer: TreeWriter, item: UUID, old: UUID, new: UUID) -> None:
        await transfer(writer, item, old, new)
        # Force the UPDATE to reach PostgreSQL before the transaction aborts.
        await writer.flush_specification()
        raise SprintConflict()

    with patch.object(services, "transfer_sprint", interrupt):
        assert (await owner.put(path, json=move)).status_code == 409
    assert (await owner.get(tree)).json() == before

    async with _client() as rival:
        rival.cookies.update(owner.cookies)
        requests = await asyncio.gather(
            owner.put(path, json=move), rival.put(path, json={**move, "destination_id": third})
        )
    assert sorted(response.status_code for response in requests) == [204, 409]
    winner = destination if requests[0].status_code == 204 else third
    retry = {**move, "destination_id": winner}
    assert (await owner.put(path, json=retry)).status_code == 204
    after = (await viewer.get(tree)).json()
    assert [plan["id"] for plan in after["sprints"] if pbi in plan["pbi_ids"]] == [winner]
    assert after["pbis"] == before["pbis"]
    assert after["tasks"] == before["tasks"]
    assert (await viewer.get(detail)).json() == specification
    assert (
        await owner.put(
            path.removesuffix("/transfer"), json={"sprint_id": winner, "included": False}
        )
    ).status_code == 204
    assert (await owner.put(path, json=retry)).status_code == 409
    assert all(pbi not in plan["pbi_ids"] for plan in (await owner.get(tree)).json()["sprints"])


async def _backlog_flow(owner: httpx.AsyncClient, viewer: httpx.AsyncClient) -> None:
    _, _, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"

    async def product(name: str) -> str:
        result = await owner.post(f"{root}/products", json={"name": name})
        return f"{root}/products/{result.json()['id']}"

    url = await product("Shop")
    other = await product("Office")
    tree = f"{url}/tree"
    endpoint = f"{tree}/backlog"

    async def create(kind: str, name: str, **fields: str | None) -> str:
        result = await owner.post(tree, json={"kind": kind, "name": name, **fields})
        assert result.status_code == 200, result.text
        return result.json()["id"]

    release = await create("release", "First")

    async def branch(name: str) -> str:
        epic = await create("epic", name, release_id=release)
        return await create("feature", "Checkout", release_id=release, epic_id=epic)

    first = await branch("Store")
    second = await branch("Delivery")
    for title, feature, scope in (
        ("D", second, None),
        ("C", first, release),
        ("B", second, release),
        ("A", first, release),
    ):
        await create("pbi", title, feature_id=feature, release_id=scope)

    async def order() -> list[Draft]:
        rows = TreeSnapshot.model_validate((await owner.get(tree)).json()).pbis
        return sorted(rows, key=lambda row: row.priority, reverse=True)

    before = await order()
    assert [row.name for row in before] == list("ABCD")
    # Simulate a stale priority calculation. The deferred index fails at commit.
    with patch(
        "app.modules.products.tree.repositories.TreeReader.highest_priority", return_value=0
    ):
        conflict = await owner.post(
            tree,
            json={
                "kind": "pbi",
                "name": "Duplicate priority",
                "feature_id": first,
                "release_id": None,
            },
        )
    assert conflict.status_code == 409
    assert conflict.json()["code"] == "data_integrity"
    assert await order() == before

    def swap(rows: list[Draft], x: int, y: int) -> dict[str, object]:
        return {
            key: rows[index].model_dump(mode="json", include={"id", "priority", "release_id"})
            for key, index in (("item", x), ("neighbor", y))
        }

    change = swap(before, 0, 2)
    invite = await owner.post(f"{root}/invitations", json={"role": "viewer"})
    key = Authenticator()
    await _enroll(viewer, invite.json()["token"], "Viewer", key)
    assert (await _sign_in(viewer, key)).status_code == 204
    assert (await viewer.put(endpoint, json=change)).status_code == 403
    assert (await owner.put(f"{other}/tree/backlog", json=change)).status_code == 404
    assert (await owner.put(endpoint, json=swap(before, 0, 0))).status_code == 422
    assert await order() == before
    assert (await owner.put(endpoint, json=change)).status_code == 204
    moved = await order()
    assert [r.name for r in moved] == list("CBAD")
    assert moved[1] == before[1]
    assert moved[3] == before[3]
    assert (await owner.put(endpoint, json=change)).status_code == 409
    assert await order() == moved
    assert (await owner.put(endpoint, json=swap(moved, 3, 2))).status_code == 204
    final = await order()
    assert [r.name for r in final] == list("CBDA")
    assert final[2].release_id is None
    assert {r.id: (r.feature_id, r.release_id) for r in final} == {
        r.id: (r.feature_id, r.release_id) for r in before
    }

    endpoint = f"{tree}/order"
    expected = [
        row.model_dump(mode="json", include={"id", "priority", "release_id"}) for row in final
    ]
    visible = [row["id"] for row in expected if row["release_id"]]
    move = {
        "kind": "pbi",
        "id": visible[-1],
        "target_id": visible[0],
        "visible": visible,
        "expected": expected,
    }
    assert (await viewer.put(endpoint, json=move)).status_code == 403
    assert (await owner.put(f"{other}/tree/order", json=move)).status_code == 409
    assert (await owner.put(endpoint, json={**move, "visible": visible[1:]})).status_code == 409
    ordered = await owner.put(endpoint, json=move)
    assert ordered.status_code == 204
    undo = f"{tree}/undo/" + ordered.headers["x-undo-id"]
    assert (await viewer.post(undo)).status_code == 403
    assert (await owner.post(undo)).status_code == 204
    assert await order() == final
    assert (await owner.post(undo)).status_code == 409
    assert (await owner.put(endpoint, json=move)).status_code == 204
    assert (await owner.put(endpoint, json=move)).status_code == 409
    assert [row.name for row in await order()] == list("ACDB")


async def _concurrent_order(
    owner: httpx.AsyncClient, editor: httpx.AsyncClient, url: str, epic: str
) -> None:
    """Only one editor can reorder the same reviewed slots."""
    snapshot = (await owner.get(url)).json()
    expected = [f["id"] for f in snapshot["features"]]
    move = {
        "kind": "feature",
        "parent_id": epic,
        "id": expected[0],
        "target_id": expected[1],
        "visible": expected,
        "expected": expected,
    }
    attempts = await asyncio.gather(
        *(client.put(f"{url}/order", json=move) for client in (editor, owner))
    )
    assert sorted(result.status_code for result in attempts) == [204, 409]
    reordered = (await owner.get(url)).json()
    assert reordered["features"] == snapshot["features"][::-1]
    assert reordered["pbis"] == snapshot["pbis"]
    winner, other = (editor, owner) if attempts[0].is_success else (owner, editor)
    undo = url + "/undo/" + next(r for r in attempts if r.is_success).headers["x-undo-id"]
    assert (await other.post(undo)).status_code == 409
    change = {**move, "visible": expected[::-1], "expected": expected[::-1]}
    assert (await other.put(url + "/order", json=change)).status_code == 204
    assert (await winner.post(undo)).status_code == 409
    assert (await owner.get(url)).json()["features"] == snapshot["features"]


async def _concurrent_changes(owner: httpx.AsyncClient, editor: httpx.AsyncClient) -> None:
    """Independent editors preserve identical siblings and cannot both move the same draft."""
    _, _, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"
    invite = await owner.post(f"{root}/invitations", json={"role": "editor"})
    key = Authenticator()
    await _enroll(editor, invite.json()["token"], "Editor", key)
    assert (await _sign_in(editor, key)).status_code == 204
    product = (await owner.post(f"{root}/products", json={"name": "Shop"})).json()
    url = f"{root}/products/{product['id']}/tree"

    async def create(client: httpx.AsyncClient, kind: str, **fields: str | None) -> str:
        result = await client.post(url, json={"kind": kind, "name": "Same", **fields})
        assert result.status_code == 200, result.text
        return result.json()["id"]

    epic = await create(owner, "epic", release_id=None)
    features = await asyncio.gather(
        *(create(client, "feature", epic_id=epic, release_id=None) for client in (owner, editor))
    )
    assert len(set(features)) == 2
    drafts = await asyncio.gather(
        *(
            create(client, "pbi", feature_id=feature, release_id=None)
            for client, feature in zip((owner, editor), features, strict=True)
        )
    )
    releases = [await create(owner, "release"), await create(editor, "release")]
    target = f"{url}/pbis/{drafts[0]}/release"
    results = await asyncio.gather(
        *(
            client.put(target, json={"expected_release_id": None, "release_id": release})
            for client, release in zip((owner, editor), releases, strict=True)
        )
    )
    assert sorted(result.status_code for result in results) == [204, 409]
    winner = releases[0] if results[0].status_code == 204 else releases[1]
    async with _client() as reloaded:
        reloaded.cookies.update(editor.cookies)
        snapshot = (await reloaded.get(url)).json()
    assert {row["id"]: row["release_ids"] for row in snapshot["features"]} == {
        features[0]: [winner],
        features[1]: [],
    }
    rows = {row["id"]: row for row in snapshot["pbis"]}
    assert {row["priority"] for row in rows.values()} == {1, 2}
    assert rows[drafts[0]]["feature_id"] == features[0]
    assert rows[drafts[0]]["release_id"] == winner
    assert rows[drafts[1]]["feature_id"] == features[1]
    assert rows[drafts[1]]["release_id"] is None

    await _concurrent_order(owner, editor, url, epic)

    # Release and sprint are independent even when two users update the same PBI.
    sprint = await owner.post(f"{url}/sprints", json={"name": "Delivery"})
    assert sprint.status_code == 200
    sprint_id = sprint.json()["id"]
    destination = next(release for release in releases if release != winner)
    reschedule, plan = await asyncio.gather(
        owner.put(target, json={"expected_release_id": winner, "release_id": destination}),
        editor.put(
            f"{url}/pbis/{drafts[0]}/sprint", json={"sprint_id": sprint_id, "included": True}
        ),
    )
    assert (reschedule.status_code, plan.status_code) == (204, 204)
    current = (await editor.get(url)).json()
    assert current["sprints"] == [{**sprint.json(), "pbi_ids": [drafts[0]]}]
    updated = {row["id"]: row for row in current["pbis"]}
    assert updated == {**rows, drafts[0]: {**rows[drafts[0]], "release_id": destination}}


async def _refine_flow(owner: httpx.AsyncClient, editor: httpx.AsyncClient) -> None:
    """Serialize conflicting choices and make a lost response safe to retry."""
    _, _, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"
    invite = await owner.post(f"{root}/invitations", json={"role": "editor"})
    key = Authenticator()
    await _enroll(editor, invite.json()["token"], "Editor", key)
    assert (await _sign_in(editor, key)).status_code == 204
    product = (await owner.post(f"{root}/products", json={"name": "Shop"})).json()
    url = f"{root}/products/{product['id']}/tree"

    async def create(client: httpx.AsyncClient, kind: str, **fields: str | None) -> str:
        result = await client.post(url, json={"kind": kind, "name": "Same", **fields})
        assert result.status_code == 200, result.text
        return result.json()["id"]

    release = await create(owner, "release")
    epic = await create(owner, "epic", release_id=release)
    source = await create(owner, "feature", epic_id=epic, release_id=release)
    first = await create(owner, "pbi", feature_id=source, release_id=release)

    async def capture() -> str:
        idea = (
            await owner.post(
                url + "/ideas",
                json={"title": "Together", "context": "One pickup", "source": "Interview"},
            )
        ).json()
        return url + "/ideas/" + idea["id"]

    path = await capture()
    before = (await owner.get(url)).json()
    new = {"kind": "new", "revision": 1, "feature_id": source}
    link = {"kind": "link", "revision": 1, "pbi_id": first}
    assert (
        await editor.put(path + "/refinement", json={**link, "pbi_id": epic})
    ).status_code == 404
    assert (await editor.put(path + "/refinement", json={**new, "revision": 2})).status_code == 409
    replies = await asyncio.gather(
        owner.put(path + "/refinement", json=new), editor.put(path + "/refinement", json=new)
    )
    assert [r.status_code for r in replies] == [200, 200]
    assert replies[0].json() == replies[1].json()
    saved = replies[0].json()
    assert saved["source"] == "Interview"
    assert (await owner.put(path + "/refinement", json=link)).status_code == 409
    assert (
        await editor.put(path, json={"kind": "edit", "revision": 2, "title": "Other"})
    ).status_code == 409
    tree = (await editor.get(url)).json()
    assert len(tree["pbis"]) == 2
    assert tree["pbis"][0] == before["pbis"][0]
    created = tree["pbis"][1]
    assert created["id"] == saved["pbi_id"]
    assert created["priority"] > tree["pbis"][0]["priority"]
    assert created["feature_id"] == source
    assert created["release_id"] is None
    assert (await owner.get(url + "/pbis/" + created["id"] + "/specification")).json()[
        "goal"
    ] == "One pickup"
    path = await capture()
    assert (await editor.put(path + "/refinement", json=link)).status_code == 200
    assert (await owner.get(url)).json()["pbis"] == tree["pbis"]
    history = (await owner.get(path)).json()
    assert len(history) == 2
    assert history[0]["pbi_id"] == first
    assert history[0]["author_id"] == history[1]["actor_id"] != history[0]["actor_id"]
    path = await capture()
    competing = await asyncio.gather(
        owner.put(path + "/refinement", json=new), editor.put(path + "/refinement", json=link)
    )
    assert sorted(r.status_code for r in competing) == [200, 409]
    assert len((await owner.get(path)).json()) == 2


async def _branch_flow(owner: httpx.AsyncClient, editor: httpx.AsyncClient) -> None:
    """Relocate atomically, detach plans and protect the product boundary."""
    _, _, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"
    invite = await owner.post(f"{root}/invitations", json={"role": "editor"})
    key = Authenticator()
    await _enroll(editor, invite.json()["token"], "Editor", key)
    assert (await _sign_in(editor, key)).status_code == 204
    product = (await owner.post(f"{root}/products", json={"name": "Shop"})).json()
    url = f"{root}/products/{product['id']}/tree"

    async def create(client: httpx.AsyncClient, kind: str, **fields: str | None) -> str:
        result = await client.post(url, json={"kind": kind, "name": "Same", **fields})
        assert result.status_code == 200, result.text
        return result.json()["id"]

    release = await create(owner, "release")
    epic = await create(owner, "epic", release_id=release)
    source = await create(owner, "feature", epic_id=epic, release_id=release)
    dest = await create(owner, "feature", epic_id=epic, release_id=None)
    first = await create(owner, "pbi", feature_id=source, release_id=release)

    async def review(kind: str, item: str) -> dict[str, object]:
        target = {"kind": kind, "id": item}
        response = await owner.post(url + "/impact", json=target)
        assert response.status_code == 200, response.text
        return {"target": target, "version": response.json()["version"], "state": "trashed"}

    end = url + "/retire"
    stale = await review("feature", source)
    second = await create(owner, "pbi", feature_id=source, release_id=None)
    assert (await editor.put(end, json={**stale, "destination_id": dest})).status_code == 409
    current = await review("feature", source)
    assert (await editor.put(end, json={**current, "destination_id": epic})).status_code == 409
    assert {p["feature_id"] for p in (await owner.get(url)).json()["pbis"]} == {source}
    moved = await editor.put(end, json={**current, "destination_id": dest})
    assert moved.status_code == 200, moved.text
    data = (await owner.get(url)).json()
    assert {p["id"] for p in data["pbis"] if p["feature_id"] == dest} == {first, second}
    assert data["features"][0]["release_ids"] == [release]
    sprint = (await owner.post(url + "/sprints", json={"name": "Next"})).json()["id"]
    assert (
        await owner.put(f"{url}/pbis/{first}/sprint", json={"sprint_id": sprint, "included": True})
    ).status_code == 204
    for kind, plan in (("sprint", sprint), ("release", release)):
        result = await editor.put(end, json=await review(kind, plan))
        assert result.status_code == 200, result.text
    data = (await owner.get(url)).json()
    assert not data["sprints"]
    assert not data["releases"]
    assert not data["features"][0]["release_ids"]
    assert not data["epics"][0]["release_ids"]
    assert len(data["pbis"]) == 2
    assert all(p["release_id"] is None for p in data["pbis"])
    task = {
        "kind": "task",
        "id": None,
        "revision": 0,
        "name": "Reserve",
        "change": "Verify",
        "limits": "",
        "criterion_ids": [],
    }
    assert (await editor.put(f"{url}/pbis/{second}/specification", json=task)).status_code == 200
    request = await review("pbi", second)
    assert (await editor.put(end, json={**request, "destination_id": first})).status_code == 200
    assert (await editor.get(url)).json()["tasks"][0]["pbi_id"] == first
    removed = await editor.put(end, json=await review("epic", epic))
    assert removed.json()["count"] == 3
    assert not (await owner.get(url)).json()["pbis"]
    whole = await review("product", product["id"])
    assert (await editor.post(url + "/impact", json=whole["target"])).status_code == 403
    assert (await editor.put(end, json=whole)).status_code == 403
    assert (await owner.put(end, json={**whole, "state": "archived"})).status_code == 200
    assert (await editor.get(url)).status_code == 404
    assert (await owner.get(f"{root}/products")).json() == []
    await _recover_branch(TreeClients(owner, editor), RecoveryScope(root, url), first, dest, sprint)
    await _undo_retirements(
        TreeClients(owner, editor),
        RecoveryScope(root, url),
        RetirementTargets(first, second, product["id"]),
        review,
    )


async def _undo_retirements(
    clients: TreeClients,
    scope: RecoveryScope,
    targets: RetirementTargets,
    review: Callable[[str, str], Awaitable[dict[str, object]]],
) -> None:
    owner, editor = clients.owner, clients.collaborator
    root, url = scope.root, scope.url
    first, second, product_id = targets.first, targets.second, targets.product_id
    end = url + "/retire"
    recover = url + "/recovery/"
    restore = root + "/recovery"
    request = await review("pbi", second)
    result = await editor.put(end, json=request)
    undo = url + "/undo/" + result.headers["x-undo-id"]
    rename = {"kind": "pbi", "id": first, "name": "Other edit", "expected_name": "Same"}
    assert (await owner.put(url + "/name", json=rename)).status_code == 204
    assert (await editor.post(undo)).status_code == 204
    assert (await editor.post(undo)).status_code == 409
    assert {p["name"] for p in (await owner.get(url)).json()["pbis"]} == {"Same", "Other edit"}
    result = await editor.put(end, json={**(await review("pbi", second)), "state": "archived"})
    async with engine.begin() as conn:
        await conn.execute(
            text("UPDATE product_undos SET expires_at = now() - interval '1 minute'")
        )
    assert (await editor.post(url + "/undo/" + result.headers["x-undo-id"])).status_code == 409
    assert (await editor.put(recover + result.json()["id"])).status_code == 204
    assert (await owner.get(restore)).json() == []
    product_request = await review("product", product_id)
    archived = await owner.put(end, json={**product_request, "state": "archived"})
    token = archived.headers["x-undo-id"]
    assert (await editor.post(url + "/undo/" + token)).status_code == 409
    assert (await owner.post(url + "/undo/" + token)).status_code == 204
    assert (await owner.get(url)).status_code == 200
    removed = await editor.put(end, json=await review("pbi", second))
    token = removed.headers["x-undo-id"]
    editor_id = (await editor.get("/api/auth/session")).json()["account"]["id"]
    assert (
        await owner.patch(
            f"{root}/members/{editor_id}?expected_role=editor", json={"role": "viewer"}
        )
    ).status_code == 204
    assert (await editor.post(url + "/undo/" + token)).status_code == 403
    assert (await owner.put(recover + removed.json()["id"])).status_code == 204


async def _recover_branch(
    clients: TreeClients,
    scope: RecoveryScope,
    first: str,
    dest: str,
    sprint: str,
) -> None:
    owner, editor = clients.owner, clients.collaborator
    root, url = scope.root, scope.url
    restore = root + "/recovery"
    assert (await editor.get(restore)).json() == []
    entries = (await owner.get(restore)).json()
    assert [row["root"]["kind"] for row in entries] == ["product"]
    token = restore + "/" + entries[0]["id"]
    assert (await editor.put(token)).status_code == 404
    assert (await owner.put(token)).status_code == 204
    assert (await owner.put(token)).status_code == 404
    entries = (await editor.get(url + "/recovery")).json()
    records = {row["root"]["kind"]: row["id"] for row in entries}
    recover = url + "/recovery/"
    assert (await editor.put(recover + records["feature"])).status_code == 409
    assert (await editor.put(recover + records["epic"])).status_code == 204
    visible = (await owner.get(url)).json()
    assert [p["id"] for p in visible["pbis"]] == [first]
    assert visible["tasks"][0]["pbi_id"] == first
    next_plan = (await owner.post(url + "/sprints", json={"name": "Changed"})).json()["id"]
    assert (
        await owner.put(
            f"{url}/pbis/{first}/sprint", json={"sprint_id": next_plan, "included": True}
        )
    ).status_code == 204
    for kind in ("feature", "pbi", "sprint", "release"):
        assert (await editor.put(recover + records[kind])).status_code == 204
    data = (await owner.get(url)).json()
    assert {s["id"]: s["pbi_ids"] for s in data["sprints"]} == {next_plan: [first], sprint: []}
    assert [p["feature_id"] for p in data["pbis"]] == [dest, dest]
    assert all(p["release_id"] is None for p in data["pbis"])
    assert (await owner.get(restore)).json() == []


@pytest.mark.integration
@pytest.mark.parametrize(
    "flow",
    [
        _refine_flow,
        _tree_flow,
        _assignment_flow,
        _sprint_flow,
        _backlog_flow,
        _concurrent_changes,
        _branch_flow,
    ],
)
def test_tree(flow: Callable[[httpx.AsyncClient, httpx.AsyncClient], Awaitable[None]]) -> None:
    """Exercise the explorer through authenticated requests."""

    async def verify() -> None:
        await _clear_identity()
        try:
            async with _client() as first, _client() as second:
                await flow(first, second)
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(verify())
