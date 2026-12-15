"""Draft editing under the product lock. No operation changes execution state."""

from uuid import UUID

from app.modules.identity.public import WorkspaceResourceNotFound
from app.platform.exceptions import ApplicationException, Definition, FailureContext
from app.schemas.specification import (
    CriterionDetail,
    Specification,
    SpecificationEdit,
    TaskDetail,
    TaskEdit,
)
from app.tree import Criterion, Pbi, PbiSpecification, Task, TaskCriterion
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession


class SpecificationChanged(ApplicationException[FailureContext]):
    """The revision or referenced children no longer match the reviewed draft."""

    definition = Definition(code="specification_changed", category="conflict", retryable=False)


async def _find(db: AsyncSession, product: UUID, pbi: UUID) -> PbiSpecification | None:
    if await db.get(Pbi, (product, pbi)) is None:
        raise WorkspaceResourceNotFound()
    return await db.scalar(
        select(PbiSpecification).where(
            PbiSpecification.product_id == product, PbiSpecification.pbi_id == pbi
        )
    )


async def _criteria(db: AsyncSession, spec: UUID) -> list[Criterion]:
    return list(
        await db.scalars(
            select(Criterion).where(Criterion.spec_id == spec).order_by(Criterion.position)
        )
    )


async def read_specification(db: AsyncSession, product: UUID, pbi: UUID) -> Specification:
    """An untouched PBI is an empty draft with revision zero."""
    spec = await _find(db, product, pbi)
    if spec is None:
        return Specification(
            revision=0,
            goal="",
            scope="",
            rules="",
            examples="",
            questions="",
            criteria=[],
            tasks=[],
        )
    links: dict[UUID, list[UUID]] = {}
    for link in await db.scalars(
        select(TaskCriterion)
        .where(TaskCriterion.spec_id == spec.id)
        .order_by(TaskCriterion.criterion_id)
    ):
        links.setdefault(link.task_id, []).append(link.criterion_id)
    tasks = await db.scalars(
        select(Task).where(Task.spec_id == spec.id).order_by(Task.name, Task.id)
    )
    return Specification(
        revision=spec.revision,
        goal=spec.goal,
        scope=spec.scope,
        rules=spec.rules,
        examples=spec.examples,
        questions=spec.questions,
        criteria=[CriterionDetail.model_validate(c) for c in await _criteria(db, spec.id)],
        tasks=[
            TaskDetail(
                id=t.id,
                name=t.name,
                change=t.change,
                limits=t.limits,
                criterion_ids=links.get(t.id, []),
            )
            for t in tasks
        ],
    )


def _edit_context(
    db: AsyncSession, spec: PbiSpecification, criteria: list[Criterion], edit: SpecificationEdit
) -> None:
    # Existing positions are stable. Only newly appended criteria have null IDs.
    if len(edit.criteria) < len(criteria):
        raise SpecificationChanged(FailureContext())
    for i, field in enumerate(edit.criteria):
        existing = criteria[i] if i < len(criteria) else None
        if field.id != (existing.id if existing else None):
            raise SpecificationChanged(FailureContext())
        if existing:
            existing.text = field.text
        else:
            db.add(Criterion(spec_id=spec.id, position=i + 1, text=field.text))
    spec.goal = edit.goal
    spec.scope = edit.scope
    spec.rules = edit.rules
    spec.examples = edit.examples
    spec.questions = edit.questions


async def _edit_task(
    db: AsyncSession, spec: UUID, criteria: list[Criterion], edit: TaskEdit
) -> None:
    if not set(edit.criterion_ids).issubset(c.id for c in criteria):
        raise SpecificationChanged(FailureContext())
    if edit.id is None:
        task = Task(spec_id=spec)
        db.add(task)
    else:
        task = await db.get(Task, (spec, edit.id))
        if task is None:
            raise SpecificationChanged(FailureContext())
        await db.execute(
            delete(TaskCriterion).where(
                TaskCriterion.spec_id == spec, TaskCriterion.task_id == edit.id
            )
        )
    task.name = edit.name
    task.change = edit.change
    task.limits = edit.limits
    await db.flush()
    db.add_all(
        TaskCriterion(spec_id=spec, task_id=task.id, criterion_id=c) for c in edit.criterion_ids
    )


async def save_specification(
    db: AsyncSession, product: UUID, pbi: UUID, edit: SpecificationEdit | TaskEdit
) -> Specification:
    """Compare and advance one revision for the PBI, criteria and all tasks."""
    spec = await _find(db, product, pbi)
    if edit.revision != (spec.revision if spec else 0):
        raise SpecificationChanged(FailureContext())
    if spec is None:
        spec = PbiSpecification(
            product_id=product,
            pbi_id=pbi,
            revision=0,
            goal="",
            scope="",
            rules="",
            examples="",
            questions="",
        )
        db.add(spec)
        await db.flush()
    criteria = await _criteria(db, spec.id)
    if isinstance(edit, TaskEdit):
        await _edit_task(db, spec.id, criteria, edit)
    else:
        _edit_context(db, spec, criteria, edit)
    spec.revision += 1
    await db.flush()
    return await read_specification(db, product, pbi)
