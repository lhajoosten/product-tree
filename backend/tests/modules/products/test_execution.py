"""Execution progress must describe required work exactly once."""

from dataclasses import replace
from uuid import uuid4

from app.modules.products.policy import DEFAULT_POLICY
from app.modules.products.tree.entities import ExecutionEvent
from app.modules.products.tree.execution import Authority, Change, outcome, parent_stage, project


def test_split_and_reopen() -> None:
    """Splitting preserves started progress and reopening undoes implementation only."""
    assert parent_stage("in_progress", ["todo", "todo"]) == "in_progress"
    assert parent_stage("ready", ["todo", "todo"]) == "ready"
    assert parent_stage("ready", ["completed", "in_review"]) == "in_review"
    assert parent_stage("ready", ["completed", "completed"]) == "implemented"
    assert parent_stage("ready", ["completed", "in_progress"]) == "in_progress"
    assert parent_stage("ready", ["completed", "cancelled"]) == "in_progress"


def test_review_requires_matching_evidence_and_independence() -> None:
    """Code and mandatory PRs cannot pass through an alternative evidence decision."""
    actor = uuid4()
    rules = DEFAULT_POLICY.model_copy(update={"separation": "independent"})
    submission = ExecutionEvent(actor_id=actor, action="submit_non_code", reason="Report v2")
    author = Authority(actor, True, True, rules, ())
    reviewer = Authority(uuid4(), False, True, rules, ())
    assert author.review_actions([submission]) == []
    assert reviewer.review_actions([submission]) == ["request_changes", "complete"]
    mandatory = replace(reviewer, rules=rules.model_copy(update={"pull_requests": "always"}))
    assert mandatory.review_actions([submission]) == ["request_changes"]
    assert reviewer.review_actions([ExecutionEvent(actor_id=actor, action="submit")]) == [
        "request_changes"
    ]


def test_cancel_and_restore_do_not_complete_or_start_work() -> None:
    """Restoring an unstarted task cannot skip a policy check."""
    task = uuid4()
    actor = uuid4()
    auth = Authority(actor, True, False, DEFAULT_POLICY, ("criteria",))
    ready = ExecutionEvent(action="ready", actor_id=actor, result="ready")
    cancelled = ExecutionEvent(action="cancel", actor_id=actor, task_id=task, result="cancelled")
    view = project(auth, [ready, cancelled], [task], 1)
    assert view.target(task).actions == ["restore"]
    result, parent = outcome(view, Change(2, 1, task, "restore", "Needed again"))
    assert (result, parent) == ("todo", "ready")
    restored = ExecutionEvent(action="restore", actor_id=actor, task_id=task, result=result)
    current = project(auth, [ready, cancelled, restored], [task], 1)
    assert "start" not in current.target(task).actions
