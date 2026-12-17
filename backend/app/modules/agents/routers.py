"""Authenticated, read-only questions about one saved PBI revision."""

from typing import Annotated

from app.modules.agents.contracts import Answer, Draft, ModelFailure
from app.modules.identity.dependencies import IdentityRoute
from app.modules.products.tree.dependencies import ReadSpecification
from app.platform.config import settings
from app.platform.exceptions import DependencyException, raises
from app.platform.http.observability import operation
from app.platform.observability.telemetry import Telemetry
from fastapi import APIRouter, Request
from pydantic import BaseModel, Field, StringConstraints


class Question(BaseModel, extra="forbid"):
    """Session and resource identifiers are never model input fields."""

    revision: int = Field(strict=True, ge=0)
    question: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)
    ]


class AgentUnavailable(DependencyException):
    """The local model could not provide an answer."""

    code = "agent_unavailable"
    message = "The local agent could not answer this question."


def agent_router() -> APIRouter:
    """Apply the same session, origin and private response policy as the explorer."""
    router = APIRouter(tags=["Agents"], route_class=IdentityRoute)

    @router.post(
        "/workspaces/{workspace_id}/products/{product_id}/tree/pbis/{pbi_id}/specification/questions",
        dependencies=[operation("agents.ask_specification")],
        operation_id="askSpecification",
    )
    @raises(AgentUnavailable)
    async def ask_specification(
        body: Question, read: ReadSpecification, request: Request
    ) -> Answer:
        """Answer using only a saved specification the caller can still read."""
        if not settings.local_agents:
            raise AgentUnavailable()

        async def current() -> Draft:
            return Draft.model_validate(await read(body.revision), from_attributes=True)

        from app.modules.agents.local import answer_question

        telemetry = getattr(request.state, "telemetry", None)
        try:
            return await answer_question(
                current, body.question, telemetry if isinstance(telemetry, Telemetry) else None
            )
        except ModelFailure as exc:
            raise AgentUnavailable() from exc

    return router
