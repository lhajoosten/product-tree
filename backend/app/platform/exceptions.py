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

    code: ClassVar[str]
    message: ClassVar[str]
    category: ClassVar[FailureCategory]

    def __init_subclass__(cls) -> None:
        """Concrete failures supply a code and inherit the category from their semantic base."""
        super().__init_subclass__()
        if "code" in vars(cls):
            cls.definition = Definition(code=cls.code, category=cls.category, retryable=False)

    def __init__(self) -> None:
        """Keep private context out of the public description."""
        super().__init__(FailureContext())


class AccessRejected(PublicException):
    """Common boundary for rejected identity operations, including operator commands."""


class ConflictException(PublicException):
    """The operation conflicts with current state."""

    category = "conflict"


class InvalidException(PublicException):
    """The supplied values cannot be accepted."""

    category = "invalid"


class UnauthenticatedException(PublicException):
    """An authenticated identity is required."""

    category = "unauthenticated"


class ForbiddenException(PublicException):
    """The requested operation is not permitted."""

    category = "forbidden"


class NotFoundException(PublicException):
    """A requested resource is unavailable to the caller."""

    category = "not_found"


class RateLimitedException(PublicException):
    """An attempt limit has been reached."""

    category = "rate_limited"


class DependencyException(PublicException):
    """A required dependency is unavailable."""

    category = "dependency"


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
