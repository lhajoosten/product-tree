"""HTTP projections of tree failures."""

from functools import partial
from typing import Literal

from app.modules.identity.http_errors import identity_responses
from app.platform.http.errors import Binding, Problem
from app.tree import AssignmentChanged, BacklogChanged


class BacklogChangedProblem(Problem):
    """Review the saved order before trying again."""

    code: Literal["backlog_changed"]


class AssignmentChangedProblem(Problem):
    """The reviewed release is no longer current."""

    code: Literal["assignment_changed"]


tree_bindings = (
    Binding(BacklogChanged, BacklogChangedProblem, "Review the updated backlog before reordering."),
    Binding(
        AssignmentChanged,
        AssignmentChangedProblem,
        "Review the current release assignment before rescheduling.",
    ),
)

tree_responses = partial(identity_responses, additional=tree_bindings)
