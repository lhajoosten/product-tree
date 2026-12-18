"""Freeze exactly the specification used by each revision in the product transaction."""

from uuid import UUID

from app.modules.products.tree.entities import PbiSpecification
from app.modules.products.tree.repositories import SpecificationRows, TreeReader, TreeWriter
from app.modules.products.tree.specification import CriterionDetail, SavedSpecification, TaskDetail
from app.modules.workspaces.public import WorkspaceResourceNotFound


def specification(rows: SpecificationRows | None) -> SavedSpecification:
    """An untouched PBI is an empty draft with revision zero."""
    if rows is None:
        return SavedSpecification(
            revision=0,
            goal="",
            scope="",
            rules="",
            examples="",
            questions="",
            criteria=[],
            tasks=[],
        )
    spec = rows.spec
    return SavedSpecification(
        revision=spec.revision,
        goal=spec.goal,
        scope=spec.scope,
        rules=spec.rules,
        examples=spec.examples,
        questions=spec.questions,
        criteria=[CriterionDetail.model_validate(c) for c in rows.criteria],
        tasks=[
            TaskDetail(
                id=t.id,
                name=t.name,
                change=t.change,
                limits=t.limits,
                criterion_ids=rows.links.get(t.id, []),
            )
            for t in rows.tasks
        ],
    )


def _snapshot(rows: SpecificationRows) -> str:
    return specification(rows).model_dump_json()


async def preserve(tree: TreeWriter, spec: PbiSpecification) -> None:
    """A first write after upgrade can still preserve the real previous content."""
    if spec.revision and not await tree.version(spec.id, spec.revision):
        tree.record_version(spec, _snapshot(await tree.load_specification(spec)), baseline=True)


async def advance(tree: TreeWriter, spec: PbiSpecification) -> SpecificationRows:
    """Flush links, task moves and retirement flags before reading the new version."""
    spec.revision += 1
    await tree.flush_specification()
    rows = await tree.load_specification(spec)
    tree.record_version(spec, _snapshot(rows), baseline=False)
    return rows


async def read(tree: TreeReader, pbi: UUID, revision: int) -> SavedSpecification:
    """Return no fabricated snapshots or hidden task content."""
    spec = await tree.find_specification(pbi)
    if not spec or not (row := await tree.version(spec.id, revision)):
        raise WorkspaceResourceNotFound()
    saved = SavedSpecification.model_validate_json(row.snapshot)
    if saved.tasks:
        visible = await tree.visible_tasks([t.id for t in saved.tasks])
        saved.tasks = [t for t in saved.tasks if t.id in visible]
    return saved


async def advance_parent(tree: TreeWriter, pbi: UUID) -> None:
    """A task leaving or rejoining the active set changes its parent version."""
    spec = await tree.find_specification(pbi)
    if not spec:
        raise WorkspaceResourceNotFound()
    await advance(tree, spec)
