"""Product queries and writes scoped to the current workspace transaction."""

from uuid import UUID

from app.modules.identity.public import WorkspaceResourceNotFound
from app.modules.products.contracts import CardBackground, ProductIcon, ProductView
from app.modules.products.entities import Product
from app.modules.products.exceptions import ProductNameTaken
from app.modules.workspaces.public import WorkspaceOperation
from app.platform.exceptions import FailureContext
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert


async def list_products(op: WorkspaceOperation) -> list[Product]:
    """Order names case-insensitively with a stable tie breaker."""
    db = op.db
    rows = await db.scalars(
        select(Product)
        .where(Product.workspace_id == op.access.workspace_id)
        .order_by(func.lower(Product.name), Product.id)
    )
    return list(rows)


async def get_product(op: WorkspaceOperation, product_id: UUID) -> Product:
    """Conceal mismatched IDs using the same failure as an absent product."""
    db = op.db
    product = await db.scalar(
        select(Product).where(
            Product.workspace_id == op.access.workspace_id, Product.id == product_id
        )
    )
    if product is None:
        raise WorkspaceResourceNotFound()
    return product


async def create_product(op: WorkspaceOperation, name: str, background: CardBackground) -> UUID:
    """Use the workspace name index to resolve concurrent duplicate inserts."""
    db = op.db
    statement = (
        insert(Product)
        .values(workspace_id=op.access.workspace_id, name=name, background=background)
        .on_conflict_do_nothing(
            index_elements=[Product.workspace_id, func.lower(func.btrim(Product.name))]
        )
        .returning(Product.id)
    )
    product_id = await db.scalar(statement)
    if product_id is None:
        raise ProductNameTaken(FailureContext())
    return product_id


async def lock_product(op: WorkspaceOperation, product_id: UUID, *, read: bool) -> ProductView:
    """Hold the root lock until the explorer operation completes."""
    product = await op.db.scalar(
        select(Product)
        .where(Product.workspace_id == op.access.workspace_id, Product.id == product_id)
        .with_for_update(read=read)
    )
    if product is None:
        raise WorkspaceResourceNotFound()
    return ProductView(product.id, product.name, product.icon, product.background)


async def set_background(
    op: WorkspaceOperation, product_id: UUID, background: CardBackground
) -> None:
    """Change only the background of the locked product."""
    await op.db.execute(
        update(Product)
        .where(Product.workspace_id == op.access.workspace_id, Product.id == product_id)
        .values(background=background)
    )


async def set_icon(op: WorkspaceOperation, product_id: UUID, icon: ProductIcon) -> None:
    """Change only the icon of the locked product."""
    await op.db.execute(
        update(Product)
        .where(Product.workspace_id == op.access.workspace_id, Product.id == product_id)
        .values(icon=icon)
    )
