"""A draft is editable independently of execution and release decisions."""

from typing import Annotated, Literal
from uuid import UUID

from app.schemas.products import Name
from pydantic import BaseModel, Field, StringConstraints, model_validator

type Notes = Annotated[str, StringConstraints(max_length=10000)]


class Context(BaseModel, extra="forbid"):
    """All sections may be incomplete while drafting."""

    goal: Notes
    scope: Notes
    rules: Notes
    examples: Notes
    questions: Notes


class CriterionEdit(BaseModel, extra="forbid"):
    """Null appends a criterion. Existing wording can change without retargeting links."""

    id: UUID | None
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class SpecificationEdit(Context):
    """Edit the specification without replacing its tasks."""

    kind: Literal["specification"]
    revision: int = Field(ge=0)
    criteria: list[CriterionEdit]


class TaskFields(BaseModel, extra="forbid"):
    """The intended change, boundaries and explicit criteria for one task."""

    name: Name
    change: Notes
    limits: Notes
    criterion_ids: list[UUID]


class TaskEdit(TaskFields):
    """Null creates a new task under the addressed PBI."""

    kind: Literal["task"]
    revision: int = Field(ge=0)
    id: UUID | None

    @model_validator(mode="after")
    def unique_links(self) -> TaskEdit:
        """A criterion can only be linked once per task."""
        if len(set(self.criterion_ids)) != len(self.criterion_ids):
            raise ValueError("Choose each criterion once.")
        return self


class TaskDetail(TaskFields):
    """An individually addressable task."""

    id: UUID


class CriterionDetail(BaseModel, from_attributes=True):
    """A stable target for task links."""

    id: UUID
    text: str


class Specification(Context):
    """One consistent revision of a PBI and its optional decomposition."""

    revision: int
    criteria: list[CriterionDetail]
    tasks: list[TaskDetail]
