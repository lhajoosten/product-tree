"""The limited specification data needed by read-only agents."""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from pydantic import BaseModel


class Criterion(BaseModel, frozen=True):
    """Wording without internal identifiers."""

    text: str


class Draft(BaseModel, frozen=True):
    """Project the HTTP response onto readable fields, excluding tasks and IDs."""

    revision: int
    goal: str
    scope: str
    rules: str
    examples: str
    questions: str
    criteria: tuple[Criterion, ...]


type ReadDraft = Callable[[], Awaitable[Draft]]


@dataclass(frozen=True)
class Answer:
    """Keep provenance separate from model-generated text."""

    revision: int
    text: str


class ModelFailure(RuntimeError):
    """No usable answer is available from the model."""
