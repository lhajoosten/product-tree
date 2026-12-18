"""Edit only a reviewed field on a visible item in the locked tree."""

from app.modules.products.public import describe_product
from app.modules.products.tree.entities import Epic, Feature
from app.modules.products.tree.exceptions import DescriptionChanged
from app.modules.products.tree.repositories import TreeWriter
from app.modules.products.tree.schemas import (
    EpicDescription,
    FeatureDescription,
    ObjectiveEdit,
    ProductDescription,
)
from app.modules.workspaces.public import WorkspaceResourceNotFound


async def update(
    tree: TreeWriter, edit: ProductDescription | EpicDescription | FeatureDescription
) -> None:
    """Only the level-specific field literals declared in the request are writable."""
    if isinstance(edit, ProductDescription):
        root = tree.product
        if root.id != edit.id:
            raise WorkspaceResourceNotFound()
        if getattr(root, edit.field) != edit.expected:
            raise DescriptionChanged()
        await describe_product(
            tree.operation,
            root.id,
            purpose=edit.value if edit.field == "purpose" else root.purpose,
            objective=edit.value if edit.field == "objective" else root.objective,
        )
        return
    row = (
        await tree.require_item(Epic, edit.id)
        if isinstance(edit, EpicDescription)
        else await tree.require_item(Feature, edit.id)
    )
    if getattr(row, edit.field) != edit.expected:
        raise DescriptionChanged()
    setattr(row, edit.field, edit.value)


async def update_objective(tree: TreeWriter, edit: ObjectiveEdit) -> None:
    """Check both fields while holding the same product lock as single-field edits."""
    root = tree.product
    if root.purpose != edit.expected.purpose or root.objective != edit.expected.objective:
        raise DescriptionChanged()
    await describe_product(
        tree.operation, root.id, purpose=edit.value.purpose, objective=edit.value.objective
    )
