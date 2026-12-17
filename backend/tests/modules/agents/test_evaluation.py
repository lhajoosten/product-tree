"""Exercise the evaluation harness with scripted model calls and real specification tools."""

import asyncio
from contextlib import ExitStack

import pytest
from app.platform.config import settings
from app.platform.observability.agents import AgentTracer
from app.platform.observability.telemetry import Telemetry
from langchain_core.language_models import BaseChatModel
from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import ExportTraceServiceRequest
from scripts.evaluate_specification import Evidence, datasets, evaluate


class ScriptedModel(FakeMessagesListChatModel):
    """The scripted responses already contain the chosen tool calls."""

    def bind_tools(self, tools: object, **kwargs: object) -> BaseChatModel:
        """Let the real workflow execute its registered tools."""
        return self


def test_corpus() -> None:
    """Require the full reference set and nonempty evidence for every case."""
    suites = datasets()
    assert set(suites) == {
        "rule-lookup",
        "acceptance-criteria",
        "combined-evidence",
        "missing-information",
        "untrusted-text",
    }
    for suite in suites.values():
        assert len({case.id for case in suite.cases}) == len(suite.cases) == 3
        for case in suite.cases:
            assert all(getattr(suite.draft, name) for name in case.sources)


def _call(section: str) -> AIMessage:
    return AIMessage(
        content="",
        tool_calls=[
            {
                "name": "read_criteria" if section == "criteria" else "read_section",
                "args": {} if section == "criteria" else {"section": section},
                "id": section,
            }
        ],
    )


@pytest.mark.parametrize(
    ("sources", "answer", "outcome"),
    [
        (["criteria", "scope", "rules"], " Blue ", "pass"),
        (["rules", "criteria"], "blue", "missing_evidence"),
        (["rules"], "green", "missing_evidence"),
        (["rules", "scope", "criteria"], "green", "answer_mismatch"),
        (["scope", "rules", "criteria"], "blue or green", "answer_mismatch"),
        ([], "blue", "workflow_error"),
    ],
)
def test_diagnosis(sources: list[str], answer: str, outcome: str) -> None:
    """A lucky guess, a wrong answer and a skipped tool have distinct diagnoses."""
    suite = datasets()["combined-evidence"]
    case = next(c for c in suite.cases if c.id == "tag")
    model = ScriptedModel(responses=[*map(_call, sources), AIMessage(content=answer)])
    result = asyncio.run(evaluate(suite.draft, case, model, [], Evidence()))
    assert result.outcome == outcome
    assert result.answer_matches == (answer.strip().lower() == "blue" if sources else None)
    assert result.reads == sources
    assert result.missing == sorted(set(case.sources) - set(sources))


def test_step_limit() -> None:
    """Distinguish exhausting graph steps from an answer based on missing evidence."""
    suite = datasets()["missing-information"]
    case = next(c for c in suite.cases if c.id == "unknown-time")
    sources = ["rules", "goal", "scope", "questions"]
    model = ScriptedModel(responses=[*map(_call, sources), AIMessage(content="UNKNOWN")])
    result = asyncio.run(evaluate(suite.draft, case, model, [], Evidence()))
    assert result.outcome == "step_limit"
    assert result.reads == sources
    assert not result.missing
    assert result.answer_matches is None


def test_trace(
    collector: dict[str, list[bytes]], openlit_collector: dict[str, list[bytes]]
) -> None:
    """The evaluation links the verdict to the model trace without exporting content."""
    suite = datasets()["rule-lookup"]
    case = suite.cases[0]
    model = ScriptedModel(responses=[_call("rules"), AIMessage(content="private-output")])
    assert settings.telemetry_endpoint
    with ExitStack() as stack:
        telemetry = Telemetry(settings, str(settings.telemetry_endpoint).rstrip("/"), stack)
        with telemetry.tracer.start_as_current_span("specification-eval") as root:
            result = asyncio.run(
                evaluate(suite.draft, case, model, [AgentTracer(telemetry)], Evidence())
            )
            trace_id = root.get_span_context().trace_id
    assert result.outcome == "answer_mismatch"
    batches = collector["/v1/traces"]
    for raw in batches + openlit_collector["/v1/traces"]:
        for private in (case.question, suite.draft.rules, "private-output", case.expected):
            assert private.encode() not in raw
    spans = [
        span
        for batch in batches
        for resource in ExportTraceServiceRequest.FromString(batch).resource_spans
        for scope in resource.scope_spans
        for span in scope.spans
    ]
    assert {int.from_bytes(span.trace_id) for span in spans} == {trace_id}
    assert {"chat", "execute_tool"} <= {span.name for span in spans}
    parent = next(span for span in spans if span.name == "specification-eval")
    attrs = {a.key: a.value.string_value for a in parent.attributes}
    assert attrs["eval.case"] == case.id
    assert attrs["eval.answer"] == "mismatch"
    assert attrs["eval.outcome"] == "answer_mismatch"
    assert attrs["eval.reads"] == "rules"
