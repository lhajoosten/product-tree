"""Shared host-only model and telemetry lifetime for interactive and smoke runs."""

import asyncio
from collections.abc import Awaitable, Callable
from functools import partial

import httpx
from app.modules.agents.client import SpecificationTarget, read_specification
from app.modules.agents.contracts import Answer, ModelFailure, ReadDraft
from app.modules.agents.workflows.specification import ask
from app.platform.config import Settings
from app.platform.lmstudio import LMStudio
from app.platform.observability.agents import AgentTracer
from app.platform.observability.telemetry import Telemetry, telemetry_lifespan
from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.language_models import BaseChatModel
from langgraph.errors import GraphRecursionError
from openai import APIError
from opentelemetry.trace import format_trace_id
from pydantic import HttpUrl


async def run_local[T](
    name: str, run: Callable[[BaseChatModel, list[BaseCallbackHandler]], Awaitable[T]]
) -> tuple[str, T]:
    """Bound model calls and drain both local trace exporters before returning."""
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
            name, record_exception=False, set_status_on_exception=False
        ) as root:
            async with asyncio.timeout(local.timeout_seconds):
                result = await run(
                    local.chat(client), [AgentTracer(telemetry, lmstudio_model=local.model)]
                )
            return format_trace_id(root.get_span_context().trace_id), result


async def query(
    api: httpx.AsyncClient, target: SpecificationTarget, question: str
) -> tuple[str, Answer]:
    """Bind the authenticated reader separately from the model's HTTP client."""
    read = partial(read_specification, api, target)
    return await run_local("specification-question", partial(ask, read, question=question))


async def answer_question(read: ReadDraft, question: str, telemetry: Telemetry | None) -> Answer:
    """Use the request's telemetry and a model client isolated from browser credentials."""
    try:
        local = LMStudio()
        callbacks: list[BaseCallbackHandler] = (
            [AgentTracer(telemetry, lmstudio_model=local.model)] if telemetry else []
        )
        async with (
            httpx.AsyncClient(trust_env=False) as client,
            asyncio.timeout(local.timeout_seconds),
        ):
            return await ask(read, local.chat(client), callbacks, question=question)
    except (TimeoutError, APIError, GraphRecursionError) as exc:
        raise ModelFailure("Local inference unavailable.") from exc
