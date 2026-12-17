"""Copy reviewed descriptive fields through the ordinary creation rules."""

from app.modules.products.tree import services
from app.modules.products.tree.entities import Epic, Feature, NamedItem, Pbi, Release, Sprint, Task
from app.modules.products.tree.exceptions import NameChanged, SpecificationChanged
from app.modules.products.tree.repositories import TreeWriter
from app.modules.products.tree.schemas import CopyFeature, CopyPbi, CopyTask, Duplicate
from app.modules.workspaces.public import WorkspaceResourceNotFound


async def _copy_pbi(tree: TreeWriter, request: CopyPbi) -> Pbi:
    source = await tree.read_specification(request.id)
    if request.revision != (source.spec.revision if source else 0):
        raise SpecificationChanged()
    new = await services.create_pbi(tree, request.name, request.feature_id, None)
    if source:
        spec = source.spec
        change = services.DraftChange(
            goal=spec.goal,
            scope=spec.scope,
            rules=spec.rules,
            examples=spec.examples,
            questions=spec.questions,
            criteria=tuple((None, c.text) for c in source.criteria),
        )
        await services.save_specification(tree, new.id, 0, change)
    return new


async def _copy_task(tree: TreeWriter, request: CopyTask) -> Task:
    source = await tree.read_specification(request.pbi_id)
    if not source or not (task := await tree.find_task(source.spec.id, request.id)):
        raise WorkspaceResourceNotFound()
    if request.expected_name != task.name:
        raise NameChanged()
    existing = {row.id for row in source.tasks}
    change = services.TaskChange(None, request.name, task.change, task.limits, ())
    updated = await services.save_specification(tree, request.pbi_id, request.revision, change)
    return next(row for row in updated.tasks if row.id not in existing)


async def duplicate(tree: TreeWriter, request: Duplicate) -> NamedItem | Task:
    """Never reuse an identity, assignment, approval or child link."""
    if isinstance(request, CopyTask):
        return await _copy_task(tree, request)
    models = {"epic": Epic, "feature": Feature, "release": Release, "sprint": Sprint, "pbi": Pbi}
    source = await tree.require_item(models[request.kind], request.id)
    if request.expected_name != source.name:
        raise NameChanged()
    if isinstance(request, CopyPbi):
        return await _copy_pbi(tree, request)
    if isinstance(request, CopyFeature):
        return await services.create_feature(tree, request.name, request.epic_id, None)
    if request.kind == "release":
        return await services.create_release(tree, request.name)
    if request.kind == "sprint":
        return await services.create_sprint(tree, request.name)
    return await services.create_epic(tree, request.name, None)
