"""Content shared between current specifications and retained revisions."""

from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, StringConstraints

type Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
type Notes = Annotated[str, StringConstraints(max_length=10000)]


class Context(BaseModel, extra="forbid"):
    """All sections may be incomplete while drafting."""

    goal: Notes
    scope: Notes
    rules: Notes
    examples: Notes
    questions: Notes


class TaskFields(BaseModel, extra="forbid"):
    """The intended change, boundaries and explicit criteria for one task."""

    name: Name
    change: Notes
    limits: Notes
    criterion_ids: list[UUID]


class TaskDetail(TaskFields):
    """An individually addressable task."""

    id: UUID


class CriterionDetail(BaseModel, from_attributes=True):
    """A stable target for task links."""

    id: UUID
    text: str


class SavedSpecification(Context):
    """One consistent revision of a PBI and its optional decomposition."""

    revision: int
    criteria: list[CriterionDetail]
    tasks: list[TaskDetail]
