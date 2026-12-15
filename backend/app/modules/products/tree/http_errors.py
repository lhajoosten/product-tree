"""HTTP projections of tree failures."""

from functools import partial
from typing import Literal

from app.modules.identity.http_errors import identity_responses
from app.modules.products.tree.exceptions import (
    AssignmentChanged,
    BacklogChanged,
    SpecificationChanged,
    SprintConflict,
    SprintNameTaken,
)
from app.platform.http.errors import Binding, Problem


class SprintConflictProblem(Problem):
    """The PBI belongs to another sprint."""

    code: Literal["sprint_conflict"]


class SprintNameTakenProblem(Problem):
    """A plan already uses this name."""

    code: Literal["sprint_name_taken"]


class SpecificationChangedProblem(Problem):
    """The submitted draft is stale."""

    code: Literal["specification_changed"]


class BacklogChangedProblem(Problem):
    """Review the saved order before trying again."""

    code: Literal["backlog_changed"]


class AssignmentChangedProblem(Problem):
    """The reviewed release is no longer current."""

    code: Literal["assignment_changed"]


tree_bindings = (
    Binding(SprintConflict, SprintConflictProblem, "Remove the PBI from its current sprint first."),
    Binding(
        SprintNameTaken, SprintNameTakenProblem, "This product already has a sprint with that name."
    ),
    Binding(
        SpecificationChanged,
        SpecificationChangedProblem,
        "Review the latest PBI draft before saving.",
    ),
    Binding(BacklogChanged, BacklogChangedProblem, "Review the updated backlog before reordering."),
    Binding(
        AssignmentChanged,
        AssignmentChangedProblem,
        "Review the current release assignment before rescheduling.",
    ),
)

tree_responses = partial(identity_responses, additional=tree_bindings)
