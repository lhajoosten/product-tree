"""Products visible to current workspace members."""

from uuid import UUID

from app.api.product_errors import product_responses
from app.modules.identity.dependencies import IdentityRoute
from app.modules.identity.public import (
    AuthenticationRequired,
    PermissionDenied,
    RequestOriginRejected,
    WorkspaceResourceNotFound,
)
from app.modules.workspaces.dependencies import EditContent, ReadContent
from app.platform.exceptions import FailureContext
from app.platform.http.observability import operation
from app.products import Product, ProductNameTaken
from app.schemas.products import ProductCreate, ProductSummary
from fastapi import APIRouter
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

router = APIRouter(
    prefix="/workspaces/{workspace_id}/products", tags=["Products"], route_class=IdentityRoute
)
_RESOURCE = (AuthenticationRequired, WorkspaceResourceNotFound)
_READ = product_responses(*_RESOURCE, validation=True)


@router.get("", dependencies=[operation("product.list")], responses=_READ)
async def list_products(op: ReadContent) -> list[ProductSummary]:
    """List only products belonging to the authorized workspace."""
    db = op.db
    rows = await db.scalars(
        select(Product)
        .where(Product.workspace_id == op.access.workspace_id)
        .order_by(func.lower(Product.name), Product.id)
    )
    return [ProductSummary(id=row.id, name=row.name) for row in rows]


@router.get("/{product_id}", dependencies=[operation("product.read")], responses=_READ)
async def get_product(product_id: UUID, op: ReadContent) -> ProductSummary:
    """Conceal a product outside the authorized workspace just like a missing product."""
    db = op.db
    product = await db.scalar(
        select(Product).where(
            Product.workspace_id == op.access.workspace_id, Product.id == product_id
        )
    )
    if product is None:
        raise WorkspaceResourceNotFound()
    return ProductSummary(id=product.id, name=product.name)


@router.post(
    "",
    dependencies=[operation("product.create")],
    status_code=201,
    responses=product_responses(
        *_RESOURCE, PermissionDenied, RequestOriginRejected, ProductNameTaken, validation=True
    ),
)
async def create_product(body: ProductCreate, op: EditContent) -> ProductSummary:
    """Create a product under the workspace write lock."""
    db = op.db
    statement = (
        insert(Product)
        .values(workspace_id=op.access.workspace_id, name=body.name, background=body.background)
        .on_conflict_do_nothing(
            index_elements=[Product.workspace_id, func.lower(func.btrim(Product.name))]
        )
        .returning(Product.id)
    )
    product_id = await db.scalar(statement)
    if product_id is None:
        raise ProductNameTaken(FailureContext())
    return ProductSummary(id=product_id, name=body.name)
