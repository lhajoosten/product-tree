"""Conflicting changes to a reviewed plan or draft."""

from app.platform.exceptions import ApplicationException, Definition, FailureContext


class AssignmentChanged(ApplicationException[FailureContext]):
    """Another edit changed the release reviewed by the planner."""

    definition = Definition(code="assignment_changed", category="conflict", retryable=False)


class BacklogChanged(ApplicationException[FailureContext]):
    """The reviewed positions or release assignments changed."""

    definition = Definition(code="backlog_changed", category="conflict", retryable=False)


class SpecificationChanged(ApplicationException[FailureContext]):
    """The revision or referenced children no longer match the reviewed draft."""

    definition = Definition(code="specification_changed", category="conflict", retryable=False)


class SprintNameTaken(ApplicationException[FailureContext]):
    """Sprint names distinguish plans within a product."""

    definition = Definition(code="sprint_name_taken", category="conflict", retryable=False)


class SprintConflict(ApplicationException[FailureContext]):
    """A PBI cannot be moved out of a different sprint implicitly."""

    definition = Definition(code="sprint_conflict", category="conflict", retryable=False)
