"""Capture and transition product-local ideas under the product lock."""

from uuid import UUID, uuid4

from app.modules.products.tree.entities import IdeaVersion
from app.modules.products.tree.exceptions import IdeaChanged
from app.modules.products.tree.repositories import TreeWriter
from app.modules.products.tree.schemas import ArchiveIdea, EditIdea, IdeaInput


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
    if old.revision != body.revision or (old.action == "archive") != (body.kind == "restore"):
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
