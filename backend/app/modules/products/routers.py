"""Products visible to current workspace members."""

from uuid import UUID

from app.modules.identity.dependencies import IdentityRoute
from app.modules.identity.public import (
    AuthenticationRequired,
    PermissionDenied,
    RequestOriginRejected,
    WorkspaceResourceNotFound,
)
from app.modules.products import repositories
from app.modules.products.exceptions import ProductNameTaken
from app.modules.products.http_errors import product_responses
from app.modules.products.schemas import ProductCreate, ProductSummary
from app.modules.workspaces.dependencies import EditContent, ReadContent
from app.platform.http.observability import operation
from fastapi import APIRouter

router = APIRouter(
    prefix="/workspaces/{workspace_id}/products", tags=["Products"], route_class=IdentityRoute
)
_RESOURCE = (AuthenticationRequired, WorkspaceResourceNotFound)
_READ = product_responses(*_RESOURCE, validation=True)


@router.get("", dependencies=[operation("product.list")], responses=_READ)
async def list_products(op: ReadContent) -> list[ProductSummary]:
    """List only products belonging to the authorized workspace."""
    rows = await repositories.list_products(op)
    return [ProductSummary(id=row.id, name=row.name) for row in rows]


@router.get("/{product_id}", dependencies=[operation("product.read")], responses=_READ)
async def get_product(product_id: UUID, op: ReadContent) -> ProductSummary:
    """Conceal a product outside the authorized workspace just like a missing product."""
    product = await repositories.get_product(op, product_id)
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
    product_id = await repositories.create_product(op, body.name, body.background)
    return ProductSummary(id=product_id, name=body.name)
