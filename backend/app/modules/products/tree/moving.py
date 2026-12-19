"""Structural moves never drop explicit release membership or reassign a PBI plan."""

from uuid import UUID

from app.modules.products.tree import versions
from app.modules.products.tree.entities import Epic, Feature, Pbi
from app.modules.products.tree.exceptions import MoveChanged
from app.modules.products.tree.execution import progress
from app.modules.products.tree.repositories import TaskContent, TreeWriter
from app.modules.products.tree.schemas import (
    MoveFeature,
    MovePbi,
    MoveTask,
    PlannedItem,
    TaskParent,
)


async def _check_plan(tree: TreeWriter, expected: PlannedItem) -> Pbi:
    item = await tree.require_item(Pbi, expected.id)
    membership = await tree.sprint_membership(item.id)
    if (
        item.release_id != expected.release_id
        or (membership.sprint_id if membership else None) != expected.sprint_id
    ):
        raise MoveChanged()
    return item


async def _feature(tree: TreeWriter, change: MoveFeature) -> None:
    item = await tree.require_item(Feature, change.id)
    destination = await tree.require_item(Epic, change.destination_id)
    if item.epic_id != change.source_id or item.epic_id == destination.id:
        raise MoveChanged()
    releases = await tree.feature_releases(item.id)
    if releases != set(change.release_ids):
        raise MoveChanged()
    for release in releases:
        await tree.include(release, destination)
    item.epic_id = destination.id
    item.sort_index = None


async def _pbi(tree: TreeWriter, change: MovePbi) -> None:
    item = await _check_plan(tree, change)
    destination = await tree.require_item(Feature, change.destination_id)
    if item.feature_id != change.source_id or item.feature_id == destination.id:
        raise MoveChanged()
    if item.release_id is not None:
        await tree.include(item.release_id, destination)
    item.feature_id = destination.id


async def _check_parent(tree: TreeWriter, parent: TaskParent, leaving: UUID | None = None) -> None:
    await _check_plan(tree, parent)
    view = await progress(tree, parent.id)
    if view.spec_revision != parent.revision or view.parent.stage not in (
        "draft",
        "ready",
        "in_progress",
    ):
        raise MoveChanged()
    if leaving is None:
        return
    if any(event.task_id == leaving for event in view.history):
        raise MoveChanged()
    # Removing a last pending task must not advance work into review or implementation.
    remaining = [t.stage for t in view.tasks if t.task_id != leaving]
    if remaining and all(stage in ("completed", "in_review") for stage in remaining):
        raise MoveChanged()


async def move_task(
    tree: TreeWriter, change: MoveTask, *, restore_order: list[UUID] | None = None
) -> None:
    """Finish undo ordering before freezing the destination revision."""
    if change.source.id == change.destination.id:
        raise MoveChanged()
    await _check_parent(tree, change.source, change.id)
    await _check_parent(tree, change.destination)
    source = await tree.find_specification(change.source.id)
    if source is None or (task := await tree.find_task(source.id, change.id)) is None:
        raise MoveChanged()
    dest = await tree.find_specification(change.destination.id)
    if dest is None:
        dest = await tree.create_specification(change.destination.id)
    links = set(change.criterion_ids)
    if len(links) != len(change.criterion_ids) or not links.issubset(
        c.id for c in await tree.criteria(dest.id)
    ):
        raise MoveChanged()
    await versions.preserve(tree, source)
    await versions.preserve(tree, dest)
    task.sort_index = None
    await tree.save_task(
        dest.id, task, TaskContent(task.name, task.change, task.limits, tuple(links))
    )
    if restore_order is not None:
        await tree.flush_specification()
        positions = {identifier: i for i, identifier in enumerate(restore_order)}
        for sibling in await tree.siblings("task", change.destination.id):
            sibling.sort_index = positions[sibling.id]
    await versions.advance(tree, source)
    await versions.advance(tree, dest)


async def move(tree: TreeWriter, change: MoveFeature | MovePbi | MoveTask) -> None:
    """Compare the reviewed source and destination under the product lock."""
    if isinstance(change, MoveFeature):
        await _feature(tree, change)
    elif isinstance(change, MovePbi):
        await _pbi(tree, change)
    else:
        await move_task(tree, change)
