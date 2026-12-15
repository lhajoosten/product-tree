"""Conflicting changes to a reviewed plan or draft."""

from typing import final

from app.platform.exceptions import ConflictException


@final
class AssignmentChanged(ConflictException):
    """The reviewed release is no longer current."""

    code = "assignment_changed"
    message = "Review the current release assignment before rescheduling."


@final
class BacklogChanged(ConflictException):
    """Review the saved order before trying again."""

    code = "backlog_changed"
    message = "Review the updated backlog before reordering."


@final
class SpecificationChanged(ConflictException):
    """The submitted draft is stale."""

    code = "specification_changed"
    message = "Review the latest PBI draft before saving."


@final
class SprintNameTaken(ConflictException):
    """A plan already uses this name."""

    code = "sprint_name_taken"
    message = "This product already has a sprint with that name."


@final
class SprintConflict(ConflictException):
    """The PBI belongs to another sprint."""

    code = "sprint_conflict"
    message = "Remove the PBI from its current sprint first."
