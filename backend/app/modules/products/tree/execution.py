"""Explicit human execution actions. The product lock protects the entire stream."""

from dataclasses import dataclass
from uuid import UUID

from app.modules.products.public import (
    AssessWork,
    Develop,
    GrantReader,
    ProductPolicy,
    StartRequirement,
    execution_policy,
    require_decision,
)
from app.modules.products.tree.entities import ExecutionEvent, Pbi
from app.modules.products.tree.exceptions import ExecutionChanged
from app.modules.products.tree.lifecycle import Action, Stage
from app.modules.products.tree.repositories import TreeReader, TreeWriter
from app.modules.products.tree.services import pin_for_start
from app.modules.workspaces.public import WorkspaceResourceNotFound


def parent_stage(direct: Stage, children: list[Stage]) -> Stage:
    """A cancelled required task still prevents implementation."""
    if not children or direct in ("draft", "cancelled"):
        return direct
    if all(s == "completed" for s in children):
        return "implemented"
    if all(s in ("completed", "in_review") for s in children):
        return "in_review"
    if direct == "ready" and all(s == "todo" for s in children):
        return "ready"
    return "in_progress"


@dataclass(frozen=True)
class Work:
    """A single target in the reviewed specification."""

    task_id: UUID | None
    stage: Stage
    actions: list[Action]


@dataclass(frozen=True)
class Progress:
    """Consistent view of execution and draft revisions."""

    spec_revision: int
    parent: Work
    tasks: list[Work]
    history: list[ExecutionEvent]
    missing: tuple[StartRequirement, ...]

    def target(self, task: UUID | None) -> Work:
        """Reject a task outside this PBI."""
        if task is None:
            return self.parent
        for work in self.tasks:
            if work.task_id == task:
                return work
        raise WorkspaceResourceNotFound()


@dataclass(frozen=True)
class Authority:
    """Current responsibilities with the effective PBI policy."""

    actor: UUID
    developer: bool
    reviewer: bool
    rules: ProductPolicy
    missing: tuple[StartRequirement, ...]

    def review_actions(self, events: list[ExecutionEvent]) -> list[Action]:
        """Only explicit non-code evidence supports completion without provider facts."""
        independent = self.actor not in implementers(events)
        review = self.reviewer and (self.rules.separation == "solo" or independent)
        actions: list[Action] = ["request_changes"] if review else []
        if (
            events[-1].action == "submit_non_code"
            and self.rules.pull_requests != "always"
            and (review or (self.developer and self.rules.review == "optional"))
        ):
            actions.append("complete")
        return actions

    def work(self, task: UUID | None, events: list[ExecutionEvent], stage: Stage) -> Work:
        """Offer only transitions that can be taken from this state."""
        actions: list[Action] = []
        if stage == "in_review":
            actions = self.review_actions(events)
        if self.developer:
            if stage == "draft":
                actions.append("ready")
            if stage in ("ready", "todo") and not self.missing:
                actions.append("start")
            if stage == "in_progress":
                actions.append("submit")
                if self.rules.pull_requests != "always":
                    actions.append("submit_non_code")
            if stage in ("completed", "implemented", "in_review"):
                actions.append("reopen")
            if stage == "cancelled":
                actions.append("restore")
            if stage in ("ready", "todo", "in_progress", "in_review"):
                actions.append("cancel")
        return Work(task, stage, actions)


def implementers(events: list[ExecutionEvent]) -> frozenset[UUID]:
    """Include every responsible developer, even across a resubmission."""
    return frozenset(
        e.actor_id for e in events if e.action in ("start", "submit", "submit_non_code", "reopen")
    )


async def authority(tree: TreeReader, pbi: UUID, *, started: bool, criteria: bool) -> Authority:
    """Check policy before offering the first start."""
    roles = await GrantReader(tree.operation, tree.product).effective()
    rules = await execution_policy(tree.operation, tree.product.id, pbi)
    missing: tuple[StartRequirement, ...] = ()
    if not started:
        item = await tree.require_item(Pbi, pbi)
        missing = rules.start_missing(
            estimated=item.estimate_minutes is not None, criteria=criteria
        )
    return Authority(
        tree.operation.access.account_id,
        "developer" in roles,
        "technical_reviewer" in roles,
        rules,
        missing,
    )


async def progress(tree: TreeReader, pbi: UUID) -> Progress:
    """Resolve current grants on every read and again under the write lock."""
    draft = await tree.read_specification(pbi)
    history = await tree.history(pbi)
    auth = await authority(
        tree,
        pbi,
        started=any(e.action == "start" for e in history),
        criteria=bool(draft and draft.criteria),
    )
    task_ids = [task.id for task in draft.tasks] if draft else []
    return project(auth, history, task_ids, draft.spec.revision if draft else 0)


def project(
    auth: Authority, history: list[ExecutionEvent], task_ids: list[UUID], revision: int
) -> Progress:
    """Fold direct and task histories against the current decomposition."""
    streams: dict[UUID | None, list[ExecutionEvent]] = {}
    for event in history:
        streams.setdefault(event.task_id, []).append(event)
    direct = streams.get(None, [])
    stage: Stage = direct[-1].result if direct else "draft"
    tasks = []
    for task_id in task_ids:
        events = streams.get(task_id, [])
        current: Stage = events[-1].result if events else "todo"
        tasks.append(
            Work(task_id, current, [])
            if stage in ("draft", "cancelled")
            else auth.work(task_id, events, current)
        )
    parent = (
        auth.work(None, direct, stage)
        if not tasks or stage == "draft"
        else Work(None, parent_stage(stage, [t.stage for t in tasks]), [])
    )
    return Progress(revision, parent, tasks, history, auth.missing)


_RESULTS: dict[Action, Stage] = {
    "ready": "ready",
    "start": "in_progress",
    "submit": "in_review",
    "submit_non_code": "in_review",
    "request_changes": "in_progress",
    "complete": "completed",
    "reopen": "in_progress",
    "cancel": "cancelled",
    "restore": "ready",
}


@dataclass(frozen=True)
class Change:
    """Caller intent against two reviewed versions."""

    version: int
    spec_revision: int
    task_id: UUID | None
    action: Action
    reason: str | None


async def apply(tree: TreeWriter, pbi: UUID, change: Change) -> Progress:
    """Validate before appending. A replay conflicts without writing a second event."""
    view = await progress(tree, pbi)
    work = view.target(change.task_id)
    if (change.version, change.spec_revision) != (len(view.history), view.spec_revision):
        raise ExecutionChanged()
    action = change.action
    if action not in work.actions:
        raise ExecutionChanged()
    if (
        action in ("cancel", "restore", "request_changes", "reopen", "submit_non_code")
        and not change.reason
    ):
        raise ExecutionChanged()
    revision = await authorize(tree, pbi, change, view)
    result, parent = outcome(view, change)
    if action == "restore" and change.task_id is None:
        await tree.release_closed_membership(pbi)
    await tree.append_event(
        ExecutionEvent(
            product_id=tree.product.id,
            pbi_id=pbi,
            task_id=change.task_id,
            actor_id=tree.operation.access.account_id,
            version=change.version + 1,
            spec_revision=view.spec_revision,
            policy_revision=revision,
            previous=work.stage,
            result=result,
            parent_before=view.parent.stage,
            parent_after=parent,
            action=action,
            reason=change.reason,
        )
    )
    return await progress(tree, pbi)


async def authorize(tree: TreeWriter, pbi: UUID, change: Change, view: Progress) -> int | None:
    """Pin only at first start and check review authority against actual implementers."""
    op = tree.operation
    product = tree.product.id
    if change.action == "start":
        return await pin_for_start(op, product, pbi, human=True)
    if change.action in ("request_changes", "complete"):
        events = [e for e in view.history if e.task_id == change.task_id]
        rules = await execution_policy(op, product, pbi)
        if change.action == "request_changes" or rules.review == "required":
            await require_decision(
                op, product, AssessWork("review", implementers(events), pbi_id=pbi), human=True
            )
            return None
        if "technical_reviewer" in await GrantReader(op, tree.product).effective():
            return None
    await require_decision(op, product, Develop(), human=True)
    return None


def outcome(view: Progress, change: Change) -> tuple[Stage, Stage]:
    """Record both the work transition and its effect on the PBI."""
    action = change.action
    result: Stage = (
        "implemented" if action == "complete" and change.task_id is None else _RESULTS[action]
    )
    if action == "restore" and change.task_id is not None:
        result = "todo"
    parent = result
    if change.task_id is not None:
        direct = next((e.result for e in reversed(view.history) if e.task_id is None), "draft")
        parent = parent_stage(
            direct, [result if t.task_id == change.task_id else t.stage for t in view.tasks]
        )
    return result, parent
