"""Products visible to current workspace members."""

from uuid import UUID

from app.api.product_errors import product_responses
from app.modules.identity.dependencies import Database, IdentityRoute, SessionToken
from app.modules.identity.public import (
    AuthenticationRequired,
    PermissionDenied,
    RequestOriginRejected,
    WorkspaceResourceNotFound,
)
from app.platform.exceptions import FailureContext
from app.platform.http.observability import operation
from app.products import Product, ProductNameTaken
from app.schemas.products import ProductCreate, ProductSummary
from app.workspaces.access import WorkspacePermission, workspace_operation
from fastapi import APIRouter
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

router = APIRouter(
    prefix="/workspaces/{workspace_id}/products", tags=["Products"], route_class=IdentityRoute
)
_RESOURCE = (AuthenticationRequired, WorkspaceResourceNotFound)
_READ = product_responses(*_RESOURCE, validation=True)


@router.get("", dependencies=[operation("product.list")], responses=_READ)
async def list_products(
    workspace_id: UUID, db: Database, token: SessionToken
) -> list[ProductSummary]:
    """List only products belonging to the authorized workspace."""
    async with workspace_operation(
        db, token, workspace_id, WorkspacePermission.READ_CONTENT
    ) as access:
        rows = await db.scalars(
            select(Product)
            .where(Product.workspace_id == access.workspace_id)
            .order_by(func.lower(Product.name), Product.id)
        )
        return [ProductSummary(id=row.id, name=row.name) for row in rows]


@router.get("/{product_id}", dependencies=[operation("product.read")], responses=_READ)
async def get_product(
    workspace_id: UUID, product_id: UUID, db: Database, token: SessionToken
) -> ProductSummary:
    """Conceal a product outside the authorized workspace just like a missing product."""
    async with workspace_operation(
        db, token, workspace_id, WorkspacePermission.READ_CONTENT
    ) as access:
        product = await db.scalar(
            select(Product).where(
                Product.workspace_id == access.workspace_id, Product.id == product_id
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
async def create_product(
    workspace_id: UUID, body: ProductCreate, db: Database, token: SessionToken
) -> ProductSummary:
    """Create a product under the workspace write lock."""
    async with workspace_operation(
        db, token, workspace_id, WorkspacePermission.EDIT_CONTENT
    ) as access:
        statement = (
            insert(Product)
            .values(workspace_id=access.workspace_id, name=body.name, background=body.background)
            .on_conflict_do_nothing(
                index_elements=[Product.workspace_id, func.lower(func.btrim(Product.name))]
            )
            .returning(Product.id)
        )
        product_id = await db.scalar(statement)
        if product_id is None:
            raise ProductNameTaken(FailureContext())
        return ProductSummary(id=product_id, name=body.name)
