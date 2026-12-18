"""Capture and transition product-local ideas under the product lock."""

from uuid import UUID, uuid4

from app.modules.products.tree import services
from app.modules.products.tree.entities import IdeaVersion, Pbi
from app.modules.products.tree.exceptions import IdeaChanged
from app.modules.products.tree.repositories import TreeWriter
from app.modules.products.tree.schemas import (
    ArchiveIdea,
    EditIdea,
    IdeaInput,
    RefineLink,
    RefineNew,
)


async def capture(tree: TreeWriter, body: IdeaInput) -> IdeaVersion:
    """Save an immutable revision with server-assigned attribution."""
    actor = tree.operation.access.account_id
    row = IdeaVersion(
        product_id=tree.product.id,
        id=uuid4(),
        revision=1,
        author_id=actor,
        actor_id=actor,
        action="capture",
        title=body.title,
        source=body.source,
        context=body.context,
    )
    await tree.save_idea(row)
    return row


async def change(tree: TreeWriter, idea_id: UUID, body: EditIdea | ArchiveIdea) -> IdeaVersion:
    """Save an immutable revision with server-assigned attribution."""
    old = (await tree.idea_history(idea_id))[0]
    if (
        old.pbi_id is not None
        or old.revision != body.revision
        or (old.action == "archive") != (body.kind == "restore")
    ):
        raise IdeaChanged()
    content = body if isinstance(body, EditIdea) else old
    row = IdeaVersion(
        product_id=tree.product.id,
        id=idea_id,
        revision=old.revision + 1,
        author_id=old.author_id,
        actor_id=tree.operation.access.account_id,
        action=body.kind,
        title=content.title,
        source=content.source,
        context=content.context,
    )
    await tree.save_idea(row)
    return row


def _retry(old: IdeaVersion, body: RefineNew | RefineLink) -> bool:
    """Match the original request even if work later moves to a different feature."""
    if old.action != "refine" or old.revision != body.revision + 1:
        return False
    if isinstance(body, RefineNew):
        return old.created_in == body.feature_id
    return old.created_in is None and old.pbi_id == body.pbi_id


async def refine(tree: TreeWriter, idea_id: UUID, body: RefineNew | RefineLink) -> IdeaVersion:
    """The product lock covers both rank allocation and recording the outcome."""
    old = (await tree.idea_history(idea_id))[0]
    if _retry(old, body):
        return old
    if old.revision != body.revision or old.action in ("archive", "refine"):
        raise IdeaChanged()
    if isinstance(body, RefineNew):
        pbi = await services.create_pbi(tree, old.title, body.feature_id, None)
        if old.context:
            await services.save_specification(tree, pbi.id, 0, services.GoalChange(old.context))
    else:
        pbi = await tree.require_item(Pbi, body.pbi_id)
    row = IdeaVersion(
        product_id=tree.product.id,
        id=idea_id,
        revision=old.revision + 1,
        author_id=old.author_id,
        actor_id=tree.operation.access.account_id,
        action="refine",
        title=old.title,
        source=old.source,
        context=old.context,
        pbi_id=pbi.id,
        created_in=body.feature_id if isinstance(body, RefineNew) else None,
    )
    await tree.save_idea(row)
    return row
