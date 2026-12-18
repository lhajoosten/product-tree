"""Single-field updates under the same lock as execution and planning."""

from uuid import UUID

from app.modules.products.public import rename_product
from app.modules.products.tree import versions
from app.modules.products.tree.entities import Epic, Feature, Pbi, Release, Sprint
from app.modules.products.tree.exceptions import NameChanged, SpecificationChanged
from app.modules.products.tree.execution import progress
from app.modules.products.tree.repositories import TreeWriter
from app.modules.products.tree.schemas import RenameItem, RenameTask
from app.modules.workspaces.public import WorkspaceResourceNotFound


def _check(current: str, expected: str) -> None:
    if current != expected:
        raise NameChanged()


async def _editable(tree: TreeWriter, pbi: UUID, task: UUID | None = None) -> None:
    view = await progress(tree, pbi)
    if view.parent.stage not in ("draft", "ready", "in_progress"):
        raise SpecificationChanged()
    if task is not None and view.target(task).stage not in ("todo", "in_progress"):
        raise SpecificationChanged()


async def rename(tree: TreeWriter, change: RenameItem | RenameTask) -> None:
    """Keep identities, links and plan assignments intact."""
    if isinstance(change, RenameTask):
        spec = await tree.find_specification(change.pbi_id)
        if spec is None or (task := await tree.find_task(spec.id, change.id)) is None:
            raise WorkspaceResourceNotFound()
        await _editable(tree, change.pbi_id, task.id)
        _check(task.name, change.expected_name)
        await versions.preserve(tree, spec)
        await tree.rename(task, change.name)
        await versions.advance(tree, spec)
        return
    if change.kind == "product":
        if change.id != tree.product.id:
            raise WorkspaceResourceNotFound()
        _check(tree.product.name, change.expected_name)
        await rename_product(tree.operation, change.id, change.name)
        return
    models = {"epic": Epic, "feature": Feature, "release": Release, "sprint": Sprint, "pbi": Pbi}
    item = await tree.require_item(models[change.kind], change.id)
    if change.kind == "pbi":
        await _editable(tree, change.id)
    _check(item.name, change.expected_name)
    await tree.rename(item, change.name)
