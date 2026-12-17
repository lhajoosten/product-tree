"""Interactive host command for one local, authenticated PBI question."""

import asyncio
import re
import warnings
from functools import partial
from getpass import GetPassWarning, getpass
from uuid import UUID

import httpx
from openai import APIError
from scripts.local_agent import run_local
from scripts.specification_agent import Answer, SpecificationTarget, ask
from scripts.verify_agent_trace import verify_trace


async def query(
    api: httpx.AsyncClient, target: SpecificationTarget, question: str
) -> tuple[str, Answer]:
    """Run the same scoped agent with the caller's separate Product Tree client."""
    return await run_local("specification-question", partial(ask, api, target, question=question))


def main() -> None:
    """Read inputs from the terminal only. Keep the cookie out of model configuration."""
    target = SpecificationTarget(
        UUID(input("Workspace ID: ")), UUID(input("Product ID: ")), UUID(input("PBI ID: "))
    )
    question = input("Question: ").strip()
    if not 1 <= len(question) <= 1000:
        raise SystemExit("Enter a question of 1 to 1000 characters.")
    with warnings.catch_warnings():
        warnings.simplefilter("error", GetPassWarning)
        token = getpass("Local pt_session cookie (hidden): ")
    if not re.fullmatch(r"[a-zA-Z0-9_-]{43}", token):
        raise SystemExit("Invalid local session format.")
    trace_id, answer = asyncio.run(_request(target, question, token))
    print(f"PBI {target.pbi} · revision {answer.revision} · trace {trace_id}")
    print("".join(c for c in answer.text if c.isprintable() or c == "\n"), flush=True)
    verify_trace(trace_id, "specification-question")
    print("Verified matching agent spans in Grafana Tempo and OpenLIT.")


async def _request(target: SpecificationTarget, question: str, token: str) -> tuple[str, Answer]:
    async with httpx.AsyncClient(
        base_url="http://127.0.0.1:8000", trust_env=False, cookies={"pt_session": token}
    ) as api:
        return await query(api, target, question)


if __name__ == "__main__":
    try:
        main()
    except httpx.HTTPStatusError as exc:
        raise SystemExit(
            f"Specification unavailable (HTTP {exc.response.status_code}). Check your session and selection."
        ) from None
    except (
        ValueError,
        GetPassWarning,
        httpx.RequestError,
        APIError,
        TimeoutError,
        RuntimeError,
    ) as exc:
        raise SystemExit(
            f"Question failed ({type(exc).__name__}). Check the local services, IDs and draft, then retry."
        ) from None
