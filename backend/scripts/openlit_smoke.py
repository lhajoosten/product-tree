"""Emit a synthetic trace without a model provider, API key or application database."""

import asyncio

from app.platform.config import Settings
from app.platform.observability.agents import AgentTracer
from app.platform.observability.telemetry import telemetry_lifespan
from langchain.agents import create_agent
from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage
from langsmith import tracing_context
from opentelemetry.trace import format_trace_id
from pydantic import HttpUrl


async def main() -> None:
    """Run a local chat agent with synthetic usage under a parent span in Grafana."""
    config = Settings(
        environment="test",
        telemetry_endpoint=HttpUrl("http://127.0.0.1:4318"),
        openlit_endpoint=HttpUrl("http://127.0.0.1:5318"),
    )
    reply = AIMessage(
        content="synthetic output",
        usage_metadata={"input_tokens": 3, "output_tokens": 5, "total_tokens": 8},
    )
    agent = create_agent(model=FakeMessagesListChatModel(responses=[reply]))
    async with telemetry_lifespan(config) as telemetry:
        if telemetry is None:
            raise RuntimeError("Telemetry is disabled")
        with telemetry.tracer.start_as_current_span("openlit-smoke") as parent:
            with tracing_context(enabled=False):
                await agent.ainvoke(
                    {"messages": ["synthetic input"]},
                    config={"callbacks": [AgentTracer(telemetry)]},
                )
            print(format_trace_id(parent.get_span_context().trace_id))


if __name__ == "__main__":
    asyncio.run(main())
