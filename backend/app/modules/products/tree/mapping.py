"""Map explorer read results and reviewed edits at the HTTP boundary."""

from uuid import UUID

from app.modules.products.public import CardBackground, ProductIcon, ProductView
from app.modules.products.tree import versions
from app.modules.products.tree.entities import Release
from app.modules.products.tree.execution import Progress, parent_stage
from app.modules.products.tree.lifecycle import Stage
from app.modules.products.tree.repositories import SpecificationRows, TreeRows
from app.modules.products.tree.schemas import (
    Activity,
    BacklogPosition,
    Blocker,
    Draft,
    Execution,
    GoalEdit,
    HistoryEntry,
    IdeaSummary,
    Note,
    PublicationEvent,
    PublicationRecord,
    ReleaseAcceptance,
    ReleasePlan,
    ScopedEpic,
    ScopedFeature,
    Specification,
    SpecificationEdit,
    SprintClosure,
    SprintPlan,
    TaskEdit,
    TaskSummary,
    TreeSnapshot,
    WorkStatus,
)
from app.modules.products.tree.services import DraftChange, GoalChange, Position, TaskChange
from pydantic import TypeAdapter


def position(value: BacklogPosition) -> Position:
    """Capture the exact position and scope the user reviewed."""
    return Position(value.id, value.priority, value.release_id)


def specification_change(
    body: SpecificationEdit | TaskEdit | GoalEdit,
) -> DraftChange | TaskChange | GoalChange:
    """Convert the discriminated edit into an immutable change."""
    if isinstance(body, GoalEdit):
        return GoalChange(body.goal)
    if isinstance(body, TaskEdit):
        return TaskChange(body.id, body.name, body.change, body.limits, tuple(body.criterion_ids))
    return DraftChange(
        goal=body.goal,
        scope=body.scope,
        rules=body.rules,
        examples=body.examples,
        questions=body.questions,
        criteria=tuple((item.id, item.text) for item in body.criteria),
    )


def _notes(rows: TreeRows) -> list[Note]:
    """Only entries on active branches can appear in the read model."""
    epics = {e.id for e in rows.epics}
    features = {f.id for f in rows.features}
    return [
        Note.model_validate(n) for n in rows.notes if n.epic_id in epics or n.feature_id in features
    ]


def _activity(rows: TreeRows) -> list[Activity]:
    """Restrict the latest work transitions to the visible tree."""
    pbis = {p.id for p in rows.pbis}
    tasks = {(t.pbi_id, t.id) for t in rows.tasks}
    return [
        Activity.model_validate(t)
        for t in rows.transitions
        if t.pbi_id in pbis and (t.task_id is None or (t.pbi_id, t.task_id) in tasks)
    ]


def _history(record: PublicationRecord, approved: ReleaseAcceptance) -> list[PublicationEvent]:
    """Fail closed on conflicting receipts. Confirmation is terminal for this approval."""
    if record.acceptance != approved:
        return []
    by_id: dict[UUID, PublicationEvent] = {}
    ordered: dict[int, PublicationEvent] = {}
    for event in record.events:
        if event.occurred_at < approved.accepted_at:
            return []
        if (
            by_id.setdefault(event.event_id, event) != event
            or ordered.setdefault(event.sequence, event) != event
        ):
            return []
    history: list[PublicationEvent] = []
    for sequence in sorted(ordered):
        event = ordered[sequence]
        history.append(event)
        if event.state == "confirmed":
            break
    return history


def release_plan(row: Release) -> ReleasePlan:
    """The frozen scope is never projected from mutable items."""
    plan = ReleasePlan.model_validate(row)
    if row.acceptance_record:
        plan.accepted = ReleaseAcceptance.model_validate_json(row.acceptance_record)
        if row.publication_record:
            record = PublicationRecord.model_validate_json(row.publication_record)
            plan.publication = _history(record, plan.accepted)
    return plan


def snapshot(product: ProductView, rows: TreeRows) -> TreeSnapshot:
    """Expose each structural identity once, including empty scope lists."""
    stages = {(t.pbi_id, t.task_id): t.result for t in rows.transitions}
    children: dict[UUID, list[Stage]] = {}
    tasks = []
    for task in rows.tasks:
        stage = stages.get((task.pbi_id, task.id), "todo")
        children.setdefault(task.pbi_id, []).append(stage)
        tasks.append(TaskSummary(id=task.id, name=task.name, pbi_id=task.pbi_id, stage=stage))
    return TreeSnapshot(
        ideas=[IdeaSummary.model_validate(row) for row in rows.ideas],
        blockers=[Blocker.model_validate(b) for b in rows.blockers],
        notes=_notes(rows),
        activity=_activity(rows),
        purpose=product.purpose,
        objective=product.objective,
        icon=TypeAdapter(ProductIcon).validate_python(product.icon),
        background=TypeAdapter(CardBackground).validate_python(product.background),
        releases=[release_plan(r) for r in rows.releases],
        epics=[
            ScopedEpic(
                id=e.id,
                problem=e.problem,
                outcome=e.outcome,
                measure=e.measure,
                name=e.name,
                release_ids=rows.epic_scope.get(e.id, []),
            )
            for e in rows.epics
        ],
        features=[
            ScopedFeature(
                id=f.id,
                capability=f.capability,
                scope=f.scope,
                exclusions=f.exclusions,
                rules=f.rules,
                examples=f.examples,
                name=f.name,
                epic_id=f.epic_id,
                release_ids=rows.feature_scope.get(f.id, []),
            )
            for f in rows.features
        ],
        pbis=[
            Draft.model_validate(p).model_copy(
                update={
                    "stage": parent_stage(
                        stages.get((p.id, None), "draft"), children.get(p.id, [])
                    ),
                    "estimate_rule": rows.pinned_estimates.get(p.id, rows.default_estimate),
                }
            )
            for p in rows.pbis
        ],
        sprints=[
            SprintPlan(
                id=s.id,
                name=s.name,
                goal=s.goal,
                start_date=s.start_date,
                end_date=s.end_date,
                capacity_minutes=s.capacity_minutes,
                version=s.version,
                state=s.state,
                closure=SprintClosure.model_validate_json(s.closure_record)
                if s.closure_record
                else None,
                pbi_ids=rows.sprint_members.get(s.id, []),
            )
            for s in rows.sprints
        ],
        tasks=tasks,
    )


def specification(rows: SpecificationRows | None) -> Specification:
    """Combine content with runtime capabilities only at the API boundary."""
    return Specification.model_validate(versions.specification(rows), from_attributes=True)


def execution_view(view: Progress) -> Execution:
    """Map the current stream without exposing persistence details."""
    return Execution(
        missing_for_start=list(view.missing),
        version=len(view.history),
        spec_revision=view.spec_revision,
        parent=WorkStatus.model_validate(view.parent, from_attributes=True),
        tasks=[WorkStatus.model_validate(work, from_attributes=True) for work in view.tasks],
        history=[HistoryEntry.model_validate(event) for event in view.history],
    )
