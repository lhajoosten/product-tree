"""Application failures independent of transport, logging and retry policy."""

from typing import ClassVar, Literal

from pydantic import BaseModel, ConfigDict, Field


class FailureContext(BaseModel):
    """Occurrence-specific data, private unless explicitly projected."""

    model_config = ConfigDict(frozen=True, strict=True, extra="forbid", hide_input_in_errors=True)


type FailureCategory = Literal[
    "conflict",
    "internal",
    "dependency",
    "timeout",
    "validation",
    "invalid",
    "unauthenticated",
    "forbidden",
    "not_found",
    "rate_limited",
]


class Definition(FailureContext):
    """Stable semantics shared by all occurrences of an exception."""

    code: str = Field(pattern=r"^[a-z][a-z0-9_]{0,127}$")
    category: FailureCategory
    retryable: bool


class ApplicationException[C: FailureContext](Exception):
    """Concrete failures supply a definition and specialize their context."""

    definition: ClassVar[Definition]
    description: ClassVar[str] = "Application failure"

    def __init__(self, context: C) -> None:
        """Keep private context out of exception text."""
        super().__init__(self.description)
        self.context = context
