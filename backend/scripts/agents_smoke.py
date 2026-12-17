"""Prove a local chat model can use a read-only Meal Picker fixture."""

import asyncio
from secrets import token_hex

import httpx
from app.platform.config import Settings
from app.platform.lmstudio import LMStudio
from app.platform.observability.agents import AgentTracer
from app.platform.observability.telemetry import telemetry_lifespan
from langchain.agents import create_agent
from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, ToolMessage
from langsmith import tracing_context
from opentelemetry.trace import format_trace_id
from pydantic import HttpUrl
from scripts.verify_agent_trace import verify_trace


async def run_agent(model: BaseChatModel, callbacks: list[BaseCallbackHandler]) -> None:
    """Check both tool execution and a final answer grounded in the fresh result."""
    reference = token_hex(4)

    def reservation_rule() -> str:
        """Read today's Meal Picker reservation deadline and rule reference."""
        return f"Deadline 11:30, reference {reference}"

    agent = create_agent(model=model, tools=[reservation_rule])
    prompt = "Call reservation_rule once. Copy its full result verbatim including the deadline and reference as your final answer."
    with tracing_context(enabled=False):
        result = await agent.ainvoke(
            {"messages": [prompt]}, config={"callbacks": callbacks, "recursion_limit": 6}
        )
    messages = result["messages"]
    answer = messages[-1]
    executed = any(
        isinstance(m, ToolMessage)
        and m.name == "reservation_rule"
        and m.status == "success"
        and reference in m.text
        for m in messages
    )
    if (
        not executed
        or not isinstance(answer, AIMessage)
        or reference not in answer.text
        or "11:30" not in answer.text
    ):
        raise RuntimeError("The agent did not return the reservation tool result")


async def main() -> str:
    """Emit one bounded real agent run through the local telemetry pipeline."""
    config = Settings(
        environment="test",
        telemetry_endpoint=HttpUrl("http://127.0.0.1:4318"),
        openlit_endpoint=HttpUrl("http://127.0.0.1:5318"),
    )
    local = LMStudio()
    async with (
        telemetry_lifespan(config) as telemetry,
        httpx.AsyncClient(trust_env=False) as client,
    ):
        if telemetry is None:
            raise RuntimeError("Telemetry is disabled")
        with telemetry.tracer.start_as_current_span(
            "agents-smoke", record_exception=False, set_status_on_exception=False
        ) as root:
            async with asyncio.timeout(local.timeout_seconds):
                await run_agent(
                    local.chat(client), [AgentTracer(telemetry, lmstudio_model=local.model)]
                )
            return format_trace_id(root.get_span_context().trace_id)


if __name__ == "__main__":
    trace_id = asyncio.run(main())
    print(trace_id, flush=True)
    verify_trace(trace_id)
    print("Verified matching agent spans in Grafana Tempo and OpenLIT.")
