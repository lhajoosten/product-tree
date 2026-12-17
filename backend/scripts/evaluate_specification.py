"""Evaluate the existing specification agent on versioned, synthetic local drafts."""

import argparse
import asyncio
import json
from pathlib import Path
from typing import Literal, get_args
from uuid import UUID

from app.modules.agents.contracts import Draft, ModelFailure
from app.modules.agents.local import run_local
from app.modules.agents.workflows.specification import ask
from app.platform.lmstudio import LMStudio
from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import ToolMessage
from langgraph.errors import GraphRecursionError
from openai import APIError
from opentelemetry.trace import format_trace_id, get_current_span
from pydantic import BaseModel, Field

DATA = Path(__file__).resolve().parents[1] / "evaluations" / "specification"
Section = Literal["goal", "scope", "rules", "examples", "questions"]


class Case(BaseModel, extra="forbid", str_strip_whitespace=True, str_min_length=1):
    """Keep the reference answer and mandatory evidence outside the model input."""

    id: str = Field(pattern=r"^[a-z0-9-]+$")
    question: str = Field(max_length=1000)
    expected: str
    sources: frozenset[Section | Literal["criteria"]] = Field(min_length=1)


class Dataset(BaseModel, extra="forbid"):
    """One synthetic revision shared by independent questions."""

    draft: Draft
    cases: list[Case] = Field(min_length=1)


def datasets() -> dict[str, Dataset]:
    """Load every dataset in stable order before making any model calls."""
    return {
        p.stem: Dataset.model_validate_json(p.read_bytes()) for p in sorted(DATA.glob("*.json"))
    }


class Evidence(BaseCallbackHandler):
    """Observe successful tool calls without retaining the arguments or returned text."""

    run_inline = True
    raise_error = True

    def __init__(self) -> None:
        """Keep pending reads separate even when tools run concurrently."""
        self.pending: dict[UUID, str] = {}
        self.reads: list[str] = []

    def on_tool_start(
        self,
        serialized: dict[str, object],
        input_str: str,
        *,
        run_id: UUID,
        inputs: dict[str, object] | None = None,
        **kwargs: object,
    ) -> None:
        """Record only known source labels, never arbitrary model arguments."""
        name = serialized.get("name")
        section = (inputs or {}).get("section")
        if name == "read_criteria":
            self.pending[run_id] = "criteria"
        elif name == "read_section" and isinstance(section, str) and section in get_args(Section):
            self.pending[run_id] = section

    def on_tool_end(self, output: object, *, run_id: UUID, **kwargs: object) -> None:
        """An error message is not evidence."""
        source = self.pending.pop(run_id, None)
        if source and isinstance(output, ToolMessage) and output.status == "success":
            self.reads.append(source)


class Result(BaseModel):
    """Report answer and retrieval independently, including simultaneous failures."""

    outcome: Literal[
        "pass",
        "missing_evidence",
        "answer_mismatch",
        "step_limit",
        "workflow_error",
        "model_error",
        "interrupted",
    ]
    reads: list[str]
    missing: list[str]
    answer_matches: bool | None
    actual: str | None


async def evaluate(
    draft: Draft,
    case: Case,
    model: BaseChatModel,
    callbacks: list[BaseCallbackHandler],
    evidence: Evidence,
) -> Result:
    """Run one unmodified question and annotate the current trace with metadata only."""

    async def read() -> Draft:
        return draft

    actual = None
    matches = None
    outcome = "interrupted"
    try:
        answer = await ask(read, model, [*callbacks, evidence], question=case.question)
        actual = answer.text
        matches = actual.strip().casefold() == case.expected.casefold()
        outcome = "pass"
        if case.sources.difference(evidence.reads):
            outcome = "missing_evidence"
        elif not matches:
            outcome = "answer_mismatch"
    except GraphRecursionError:
        outcome = "step_limit"
    except ModelFailure:
        outcome = "workflow_error"
    except APIError:
        outcome = "model_error"
    finally:
        missing = sorted(case.sources.difference(evidence.reads))
        get_current_span().set_attributes(
            {
                "eval.case": case.id,
                "eval.outcome": outcome,
                "eval.reads": ",".join(evidence.reads),
                "eval.missing": ",".join(missing),
                "eval.answer": "unavailable"
                if matches is None
                else "match"
                if matches
                else "mismatch",
            }
        )

    return Result(
        outcome=outcome,
        reads=evidence.reads,
        missing=missing,
        answer_matches=matches,
        actual=actual,
    )


async def run(name: str, draft: Draft, case: Case) -> bool:
    """Use a fresh local model client and trace for each case, including failures."""
    trace_id = ""
    evidence = Evidence()

    async def invoke(model: BaseChatModel, callbacks: list[BaseCallbackHandler]) -> Result:
        nonlocal trace_id
        root = get_current_span()
        trace_id = format_trace_id(root.get_span_context().trace_id)
        root.set_attribute("eval.dataset", name)
        return await evaluate(draft, case, model, callbacks, evidence)

    try:
        _, result = await run_local("specification-eval", invoke)
    except TimeoutError:
        result = Result(
            outcome="interrupted",
            reads=evidence.reads,
            missing=sorted(case.sources.difference(evidence.reads)),
            answer_matches=None,
            actual=None,
        )
    print(
        json.dumps(
            {
                "dataset": name,
                "case": case.id,
                "revision": draft.revision,
                "expected": case.expected,
                **result.model_dump(),
                "trace_id": trace_id,
            }
        ),
        flush=True,
    )
    return result.outcome == "pass"


async def main() -> int:
    """Emit JSON Lines and exit unsuccessfully if any case fails."""
    suites = datasets()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", choices=sorted(suites))
    args = parser.parse_args()
    passed = total = 0
    print(json.dumps({"model": LMStudio().model}), flush=True)
    for name, suite in suites.items():
        if args.dataset and name != args.dataset:
            continue
        for case in suite.cases:
            passed += await run(name, suite.draft, case)
            total += 1
    print(json.dumps({"passed": passed, "total": total}))
    return int(not total or passed != total)


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
