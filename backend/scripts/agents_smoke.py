"""Exercise the specification workflow using only synthetic Meal Picker data."""

import asyncio
from secrets import token_hex

from app.modules.agents.contracts import Draft
from app.modules.agents.local import run_local
from app.modules.agents.workflows.specification import ask
from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.language_models import BaseChatModel
from scripts.verify_agent_trace import verify_trace


async def run_agent(model: BaseChatModel, callbacks: list[BaseCallbackHandler]) -> None:
    """Require the model to return a fresh value obtained through read_section."""
    reference = token_hex(4)

    async def fixture() -> Draft:
        return Draft(
            revision=1,
            goal="",
            scope="",
            rules=f"Deadline 11:30, reference {reference}",
            examples="",
            questions="",
            criteria=(),
        )

    prompt = "Call read_section with section rules once. Copy the full result verbatim including the deadline and reference as your final answer."
    answer = await ask(fixture, model, callbacks, question=prompt)
    if reference not in answer.text or "11:30" not in answer.text:
        raise RuntimeError("The agent did not return the reservation tool result")


if __name__ == "__main__":
    trace_id, _ = asyncio.run(run_local("agents-smoke", run_agent))
    print(trace_id, flush=True)
    verify_trace(trace_id)
    print("Verified matching agent spans in Grafana Tempo and OpenLIT.")
