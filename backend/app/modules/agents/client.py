"""Authorized, read-only client for the explorer specification endpoint."""

from dataclasses import dataclass
from uuid import UUID

import httpx
from app.modules.agents.contracts import Draft
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator


@dataclass(frozen=True)
class SpecificationTarget:
    """The caller selects the resource before model execution."""

    workspace: UUID
    product: UUID
    pbi: UUID

    @property
    def path(self) -> str:
        """Use the explorer's read route for every authorization decision."""
        return f"/api/workspaces/{self.workspace}/products/{self.product}/tree/pbis/{self.pbi}/specification"


async def read_specification(api: httpx.AsyncClient, target: SpecificationTarget) -> Draft:
    """Never pass an error body, credentials or response headers to a tool."""
    headers: dict[str, str] = {}
    TraceContextTextMapPropagator().inject(headers)
    headers.pop("tracestate", None)
    response = await api.get(target.path, headers=headers, follow_redirects=False)
    return Draft.model_validate_json(response.raise_for_status().content)
