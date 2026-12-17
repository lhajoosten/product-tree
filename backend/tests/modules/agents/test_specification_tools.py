"""Model and API boundaries for a single authorized specification question."""

import asyncio
import json
from functools import partial
from uuid import uuid4

import httpx
import pytest
from app.modules.agents.client import SpecificationTarget, read_specification
from app.modules.agents.contracts import Answer
from app.modules.agents.workflows.specification import ask
from app.platform.lmstudio import LMStudio


async def _run(statuses: list[int], tool: str = "read_section") -> Answer:
    target = SpecificationTarget(uuid4(), uuid4(), uuid4())
    reads = iter(statuses)
    events: list[str] = []

    def api_request(request: httpx.Request) -> httpx.Response:
        assert request.method == "GET"
        assert request.url.path == target.path
        assert request.headers["cookie"] == "pt_session=private-session"
        events.append("read")
        code = next(reads)
        if code >= 400:
            return httpx.Response(code, json={"error": "private-error"})
        return httpx.Response(
            200,
            json={
                "goal": "private-goal",
                "revision": code,
                "scope": "",
                "rules": "Close at noon.",
                "questions": "",
                "examples": "",
                "tasks": [],
                "criteria": [{"id": str(uuid4()), "text": "No late orders."}],
            },
        )

    def chat(request: httpx.Request) -> httpx.Response:
        events.append("chat")
        assert "cookie" not in request.headers
        assert b"private-" not in request.content
        assert str(target.pbi).encode() not in request.content
        body = json.loads(request.content)
        parameters = {
            tool["function"]["name"]: tool["function"]["parameters"]["properties"]
            for tool in body["tools"]
        }
        assert set(parameters) == {"read_section", "read_criteria"}
        assert set(parameters["read_section"]) == {"section"}
        assert parameters["read_criteria"] == {}
        last = body["messages"][-1]
        if last["role"] == "user":
            assert events == ["read", "chat"]
            args = {"section": "rules"} if tool == "read_section" else {}
            call = {
                "id": "read",
                "type": "function",
                "function": {"name": tool, "arguments": json.dumps(args)},
            }
            message = {"role": "assistant", "content": None, "tool_calls": [call]}
            reason = "tool_calls"
        else:
            assert last["role"] == "tool"
            message = {"role": "assistant", "content": last["content"]}
            reason = "stop"
        return httpx.Response(
            200,
            json={
                "model": "local",
                "choices": [{"index": 0, "message": message, "finish_reason": reason}],
            },
        )

    async with (
        httpx.AsyncClient(
            base_url="http://localhost",
            transport=httpx.MockTransport(api_request),
            cookies={"pt_session": "private-session"},
        ) as api,
        httpx.AsyncClient(transport=httpx.MockTransport(chat)) as client,
    ):
        answer = await ask(
            partial(read_specification, api, target),
            LMStudio().chat(client),
            [],
            question="When is the deadline?",
        )
        assert events == ["read", "chat", "read", "chat", "read"]
        return answer


@pytest.mark.parametrize(
    ("tool", "text"), [("read_section", "Close at noon."), ("read_criteria", "No late orders.")]
)
def test_read_only(tool: str, text: str) -> None:
    """Expose just the selected text and return its independently checked revision."""
    assert asyncio.run(_run([3, 3, 3], tool)) == Answer(3, text)


@pytest.mark.parametrize("reads", [[401], [1, 404], [1, 1, 403]])
def test_lost_access(reads: list[int]) -> None:
    """Fail closed before model use, during a tool call and before display."""
    with pytest.raises(httpx.HTTPStatusError) as denied:
        asyncio.run(_run(reads))
    assert denied.value.response.status_code == reads[-1]


@pytest.mark.parametrize("reads", [[1, 2], [1, 1, 2]])
def test_changed_draft(reads: list[int]) -> None:
    """Discard mixed revisions and answers that have already gone stale."""
    with pytest.raises(RuntimeError, match="specification changed"):
        asyncio.run(_run(reads))
