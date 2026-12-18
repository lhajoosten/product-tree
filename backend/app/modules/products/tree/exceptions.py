"""Conflicting changes to a reviewed plan or draft."""

from typing import final

from app.platform.exceptions import ConflictException


@final
class MoveChanged(ConflictException):
    """The preview is obsolete or the task is protected."""

    code = "move_changed"
    message = "Check both parents, planning, and task progress before moving."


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
    message = "Review the current sprint membership before changing it."


@final
class EstimateChanged(ConflictException):
    """The estimate changed since the user opened the PBI."""

    code = "estimate_changed"
    message = "Reload the PBI to review the current estimate."


@final
class EstimateRequired(ConflictException):
    """This sprint addition needs an estimate."""

    code = "estimate_required"
    message = "Estimate this PBI before adding it to a sprint."


@final
class ExecutionChanged(ConflictException):
    """The reviewed execution action is no longer available."""

    code = "execution_changed"
    message = "Review the latest work, requirements and available actions before trying again."


@final
class NameChanged(ConflictException):
    """The item no longer has the name the editor saw."""

    code = "name_changed"
    message = "Review the current name before renaming this item."


@final
class ImpactChanged(ConflictException):
    """The reviewed set of work or its state has changed."""

    code = "impact_changed"
    message = "This work changed. Review the impact again before continuing."


@final
class RestoreParent(ConflictException):
    """An independently hidden ancestor must be restored first."""

    code = "restore_parent"
    message = "Restore the parent first, then try this item again."


@final
class RestoreConflict(ConflictException):
    """Revealing the saved branch would violate current work constraints."""

    code = "restore_conflict"
    message = "Review the current plan, criteria and execution before restoring this work."


@final
class UndoUnavailable(ConflictException):
    """Undo is time-limited, actor-bound and never overwrites newer work."""

    code = "undo_unavailable"
    message = "Undo expired or the work changed. Review the current work or open Archive & trash."


@final
class DescriptionChanged(ConflictException):
    """This exact field was changed after the editor opened."""

    code = "description_changed"
    message = "Review the latest description before editing this field again."


@final
class NoteResolved(ConflictException):
    """A second resolution should never overwrite the first actor."""

    code = "note_resolved"
    message = "This entry has already been resolved."


class BlockerResolved(ConflictException):
    """Keep the first decision on concurrent resolutions."""

    code = "blocker_resolved"
    message = "This task blocker has already been resolved."


@final
class IdeaChanged(ConflictException):
    """The idea has changed since it was opened."""

    code = "idea_changed"
    message = "The idea has changed. Reopen it before trying again."


@final
class SprintChanged(ConflictException):
    """The reviewed plan or active sprint has changed."""

    code = "sprint_changed"
    message = "Check the latest plan, membership and archived work. Only one sprint can be active."


@final
class ReleaseBlocked(ConflictException):
    """Release authorization or the reviewed scope no longer permits this write."""

    code = "release_blocked"
    message = "The release is locked or the reviewed candidate is no longer eligible."
