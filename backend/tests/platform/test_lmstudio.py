"""Exercise the local agent's tool round trip through the real chat adapter."""

import asyncio
import json
from pathlib import Path

import httpx
import pytest
from app.platform.lmstudio import LMStudio
from pydantic import ValidationError
from scripts.agents_smoke import run_agent


def test_local_configuration() -> None:
    """Only permit local inference and redact the optional credential."""
    config = LMStudio(token="private-credential")
    assert "private-credential" not in repr(config)
    with pytest.raises(ValidationError):
        LMStudio(port=65536)


def test_private_relay(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """A Docker request must use the private socket and fail closed if it disappears."""
    path = tmp_path / "chat.sock"
    monkeypatch.setattr("app.platform.lmstudio.RELAY_SOCKET", str(path))
    monkeypatch.setenv("LMSTUDIO_RELAY", "true")

    async def serve(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        await reader.readuntil(b"\r\n\r\n")
        writer.write(b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nrelay")
        await writer.drain()
        writer.close()
        await writer.wait_closed()

    async def verify() -> None:
        async with LMStudio().client() as client:
            url = "http://127.0.0.1:1234/v1/models"
            async with await asyncio.start_unix_server(serve, path):
                assert (await client.get(url)).text == "relay"
            with pytest.raises(httpx.ConnectError):
                await client.get(url)

    asyncio.run(verify())


def test_tool_round_trip(monkeypatch: pytest.MonkeyPatch) -> None:
    """Require the model to read the result, even if it already knows a plausible answer."""

    def respond(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == "http://127.0.0.1:1234/v1/chat/completions"
        assert request.headers["authorization"] == "Bearer local-test"
        data = json.loads(request.content)
        assert data["model"] == "google/gemma-4-12b-qat"
        last = data["messages"][-1]
        if last["role"] == "user":
            assert "read_section" in {tool["function"]["name"] for tool in data["tools"]}
            call = {
                "id": "lookup",
                "type": "function",
                "function": {"name": "read_section", "arguments": '{"section":"rules"}'},
            }
            message = {"role": "assistant", "content": None, "tool_calls": [call]}
            reason = "tool_calls"
        else:
            assert last["role"] == "tool"
            assert last["tool_call_id"] == "lookup"
            message = {"role": "assistant", "content": last["content"] if echo else "12:00"}
            reason = "stop"
        return httpx.Response(
            200,
            json={
                "model": data["model"],
                "choices": [{"index": 0, "message": message, "finish_reason": reason}],
            },
        )

    monkeypatch.setenv("OPENAI_API_KEY", "unrelated")
    monkeypatch.setenv("OPENAI_BASE_URL", "https://external.invalid")

    async def invoke() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            config = LMStudio(token="local-test", port=1234, model="google/gemma-4-12b-qat")
            await run_agent(config.chat(client), [])

    echo = True
    asyncio.run(invoke())
    echo = False
    with pytest.raises(RuntimeError, match="tool result"):
        asyncio.run(invoke())
