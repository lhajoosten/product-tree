"""Read saved specifications through the same browser session as the explorer."""

import asyncio
import json
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx
import pytest
from app.modules.agents.client import SpecificationTarget, read_specification
from app.platform.config import settings
from app.platform.lmstudio import LMStudio

from .browser import ORIGIN, Authenticator, _bootstrap, _clear_identity, _client, _enroll, _sign_in
from .database import engine


async def _create(owner: httpx.AsyncClient, viewer: httpx.AsyncClient) -> SpecificationTarget:
    _, _, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"
    invite = await owner.post(f"{root}/invitations", json={"role": "viewer"})
    key = Authenticator()
    await _enroll(viewer, invite.json()["token"], "Viewer", key)
    assert (await _sign_in(viewer, key)).status_code == 204
    product = (
        (await owner.post(f"{root}/products", json={"name": "Meal Picker"}))
        .raise_for_status()
        .json()["id"]
    )
    tree = f"{root}/products/{product}/tree"

    async def create(kind: str, name: str, **fields: str) -> str:
        data = {"kind": kind, "name": name, "release_id": None, **fields}
        return str((await owner.post(tree, json=data)).raise_for_status().json()["id"])

    epic = await create("epic", "Ordering")
    feature = await create("feature", "Reservations", epic_id=epic)
    pbi = await create("pbi", "Reserve a meal", feature_id=feature)
    target = SpecificationTarget(UUID(workspace), UUID(product), UUID(pbi))
    body = {
        "kind": "specification",
        "revision": 0,
        "goal": "Manage reservations",
        "scope": "Lunch",
        "rules": "Reservations close at 10:47.",
        "examples": "",
        "questions": "",
        "criteria": [{"id": None, "text": "Reject late reservations."}],
    }
    assert (await viewer.put(target.path, json=body)).status_code == 403
    (await owner.put(target.path, json=body)).raise_for_status()
    return target


async def _question_flow(viewer: httpx.AsyncClient, target: SpecificationTarget) -> None:
    url = target.path + "/questions"
    body = {"question": "When do reservations close?", "revision": 1}
    wrong_origin = await viewer.post(url, json=body, headers={"Origin": "https://other.invalid"})
    assert wrong_origin.status_code == 403
    assert (await viewer.post(url, json={**body, "revision": 0})).status_code == 409
    assert (await viewer.post(url, json={**body, "question": " "})).status_code == 422
    assert (await viewer.post(url, json={**body, "pbi_id": str(uuid4())})).status_code == 422


async def _answer_flow(viewer: httpx.AsyncClient, target: SpecificationTarget) -> None:
    url = target.path + "/questions"
    body = {"question": "When do reservations close?", "revision": 1}
    expire = False

    async def chat(request: httpx.Request) -> httpx.Response:
        assert "cookie" not in request.headers
        assert str(target.pbi).encode() not in request.content
        last = json.loads(request.content)["messages"][-1]
        if last["role"] == "user":
            call = {
                "id": "read",
                "type": "function",
                "function": {"name": "read_section", "arguments": json.dumps({"section": "rules"})},
            }
            message = {"role": "assistant", "content": None, "tool_calls": [call]}
            reason = "tool_calls"
        else:
            assert last["role"] == "tool"
            assert last["content"] == "Reservations close at 10:47."
            if expire:
                assert (await viewer.delete("/api/auth/session")).status_code == 204
            message = {"role": "assistant", "content": "10:47"}
            reason = "stop"
        return httpx.Response(
            200,
            json={
                "model": "local",
                "choices": [{"index": 0, "message": message, "finish_reason": reason}],
            },
        )

    with patch.object(LMStudio, "chat", side_effect=TimeoutError):
        unavailable = await viewer.post(url, json=body)
        assert unavailable.status_code == 503
    async with httpx.AsyncClient(transport=httpx.MockTransport(chat)) as client:
        with patch.object(LMStudio, "chat", return_value=LMStudio().chat(client)):
            answer = (await viewer.post(url, json=body)).raise_for_status()
            assert answer.json() == {"revision": 1, "text": "10:47"}
            assert "no-store" in answer.headers["cache-control"]
            expire = True
            denied = await viewer.post(url, json=body)
            assert denied.status_code == 401
            assert "10:47" not in denied.text
            assert (await viewer.post(url, json=body)).status_code == 401


async def _scenario() -> None:
    async with _client() as owner, _client() as viewer:
        target = await _create(owner, viewer)
        assert (await viewer.get(target.path)).json()["can_ask"]
        with patch.object(settings, "enable_local_agents", False):
            assert not (await viewer.get(target.path)).json()["can_ask"]
            disabled = await viewer.post(
                target.path + "/questions", json={"revision": 1, "question": "Rules?"}
            )
            assert disabled.status_code == 503
        await _question_flow(viewer, target)
        saved = await read_specification(viewer, target)
        assert saved.revision == 1
        assert saved.rules == "Reservations close at 10:47."
        assert saved.criteria[0].text == "Reject late reservations."
        sibling = await owner.post(
            f"/api/workspaces/{target.workspace}/products", json={"name": "Office"}
        )
        other_product = UUID(sibling.raise_for_status().json()["id"])
        for other in (
            SpecificationTarget(uuid4(), target.product, target.pbi),
            SpecificationTarget(target.workspace, other_product, target.pbi),
            SpecificationTarget(target.workspace, target.product, uuid4()),
        ):
            with pytest.raises(httpx.HTTPStatusError) as denied:
                await read_specification(viewer, other)
            assert denied.value.response.status_code == 404
            denied_question = await viewer.post(
                other.path + "/questions", json={"revision": 1, "question": "Rules?"}
            )
            assert denied_question.status_code == 404
        await _answer_flow(viewer, target)
        with pytest.raises(httpx.HTTPStatusError) as expired:
            await read_specification(viewer, target)
        assert expired.value.response.status_code == 401
        assert await read_specification(owner, target) == saved


@pytest.mark.integration
def test_specification_access() -> None:
    """A signed-in viewer can only read within the selected scope and current session."""

    async def verify() -> None:
        await _clear_identity()
        try:
            await _scenario()
        finally:
            await _clear_identity()
            await engine.dispose()

    with (
        patch.object(settings, "auth_origin", ORIGIN),
        patch.object(settings, "enable_local_agents", True),
    ):
        asyncio.run(verify())
