"""HTTP projections of product and tree failures."""

from functools import partial
from typing import Literal

from app.modules.identity.http_errors import identity_responses
from app.platform.http.errors import Binding, Problem
from app.products import (
    AssignmentChanged,
    BacklogChanged,
    ProductNameTaken,
    SpecificationChanged,
    SprintConflict,
    SprintNameTaken,
)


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


class ProductNameTakenProblem(Problem):
    """The name is already in use in this workspace."""

    code: Literal["product_name_taken"]


product_bindings = (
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
    Binding(
        ProductNameTaken,
        ProductNameTakenProblem,
        "This workspace already has a product with that name.",
    ),
)

product_responses = partial(identity_responses, additional=product_bindings)
