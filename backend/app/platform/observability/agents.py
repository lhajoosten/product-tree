"""Per-invocation LangChain callbacks for the application's own OpenTelemetry pipeline."""

from uuid import UUID

from app.platform.observability.telemetry import Telemetry
from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, LLMResult
from openlit.semcov import SemanticConvention as GenAI
from opentelemetry.trace import Span, SpanKind, StatusCode, set_span_in_context


class AgentTracer(BaseCallbackHandler):
    """Trace LangGraph and LangChain operations without exporting user content."""

    run_inline = True

    def __init__(self, telemetry: Telemetry, *, lmstudio_model: str | None = None) -> None:
        """Use a fresh handler per invocation so run IDs never cross requests."""
        self._model = lmstudio_model
        self._tracer = telemetry.agent_tracer
        self._spans: dict[UUID, Span] = {}

    def _start(self, operation: str, run_id: UUID, parent_run_id: UUID | None) -> None:
        # Callback starts and ends can run in different tasks. Use explicit parentage
        # rather than leaving a context attached across callbacks.
        parent = self._spans.get(parent_run_id) if parent_run_id else None
        self._spans[run_id] = self._tracer.start_span(
            operation,
            context=set_span_in_context(parent) if parent else None,
            kind=SpanKind.CLIENT
            if operation == GenAI.GEN_AI_OPERATION_TYPE_CHAT
            else SpanKind.INTERNAL,
            attributes={
                GenAI.GEN_AI_OPERATION: operation,
                GenAI.GEN_AI_PROVIDER_NAME: GenAI.GEN_AI_SYSTEM_LANGCHAIN,
            },
        )

    def on_chain_start(
        self, *args: object, run_id: UUID, parent_run_id: UUID | None = None, **kwargs: object
    ) -> None:
        """Record graphs and their nested steps."""
        self._start(GenAI.GEN_AI_OPERATION_TYPE_FRAMEWORK, run_id, parent_run_id)

    def on_chat_model_start(
        self, *args: object, run_id: UUID, parent_run_id: UUID | None = None, **kwargs: object
    ) -> None:
        """Ignore prompts, serialized model settings and caller metadata."""
        self._start(GenAI.GEN_AI_OPERATION_TYPE_CHAT, run_id, parent_run_id)

        if self._model:
            span = self._spans[run_id]
            span.set_attribute(GenAI.GEN_AI_PROVIDER_NAME, "lmstudio")
            span.set_attribute("gen_ai.request.model", self._model)

    def on_tool_start(
        self, *args: object, run_id: UUID, parent_run_id: UUID | None = None, **kwargs: object
    ) -> None:
        """Omit tool parameters, descriptions and results."""
        self._start(GenAI.GEN_AI_OPERATION_TYPE_TOOLS, run_id, parent_run_id)

    def on_llm_end(self, response: LLMResult, *, run_id: UUID, **kwargs: object) -> None:
        """Only export token counts from standardized usage metadata."""
        span = self._spans.get(run_id)
        if span and response.generations and response.generations[0]:
            result = response.generations[0][0]
            if isinstance(result, ChatGeneration) and isinstance(result.message, AIMessage):
                usage = result.message.usage_metadata
                if usage:
                    span.set_attribute(GenAI.GEN_AI_USAGE_INPUT_TOKENS, usage["input_tokens"])
                    span.set_attribute(GenAI.GEN_AI_USAGE_OUTPUT_TOKENS, usage["output_tokens"])
        self._finish(run_id=run_id)

    def _finish(self, *args: object, run_id: UUID, **kwargs: object) -> None:
        if span := self._spans.pop(run_id, None):
            span.end()

    def _fail(self, *args: object, run_id: UUID, **kwargs: object) -> None:
        if span := self._spans.pop(run_id, None):
            span.set_status(StatusCode.ERROR)
            span.end()

    on_tool_end = on_chain_end = _finish
    on_tool_error = on_chain_error = on_llm_error = _fail
