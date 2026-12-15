"""Application failures independent of transport, logging and retry policy."""

from collections.abc import Callable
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


class PublicException(ApplicationException[FailureContext]):
    """A fixed public message without occurrence-specific data."""

    message: ClassVar[str]

    def __init__(self) -> None:
        """Keep private context out of the public description."""
        super().__init__(FailureContext())


class ConflictException(PublicException):
    """The operation conflicts with current state."""

    code: ClassVar[str]

    def __init_subclass__(cls) -> None:
        """Define conflict semantics once for concrete failures."""
        super().__init_subclass__()
        cls.definition = Definition(code=cls.code, category="conflict", retryable=False)


type Failures = tuple[type[ApplicationException], ...]
_DECLARATIONS = "__declared_failures__"


def declared_failures(func: object) -> Failures:
    """Return declarations without executing the callable."""
    return getattr(func, _DECLARATIONS, ())


def raises(*exceptions: type[ApplicationException]):
    """Declare possible failures without wrapping a callable or changing its signature."""

    def decorate[F: Callable[..., object]](func: F) -> F:
        setattr(func, _DECLARATIONS, (*declared_failures(func), *exceptions))
        return func

    return decorate
