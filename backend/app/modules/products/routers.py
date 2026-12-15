"""Products visible to current workspace members."""

from uuid import UUID

from app.modules.identity.dependencies import IdentityRoute
from app.modules.identity.public import WorkspaceResourceNotFound
from app.modules.products.dependencies import ReadProducts, WriteProducts
from app.modules.products.exceptions import ProductNameTaken
from app.modules.products.schemas import ProductCreate, ProductSummary
from app.platform.exceptions import raises
from app.platform.http.observability import operation
from fastapi import APIRouter


def product_router() -> APIRouter:
    """Build fresh route contracts for each application."""
    router = APIRouter(
        prefix="/workspaces/{workspace_id}/products", tags=["Products"], route_class=IdentityRoute
    )

    @router.get("", dependencies=[operation("product.list")])
    async def list_products(reader: ReadProducts) -> list[ProductSummary]:
        """List only products belonging to the authorized workspace."""
        rows = await reader.list_products()
        return [ProductSummary(id=row.id, name=row.name) for row in rows]

    @router.get("/{product_id}", dependencies=[operation("product.read")])
    @raises(WorkspaceResourceNotFound)
    async def get_product(product_id: UUID, reader: ReadProducts) -> ProductSummary:
        """Conceal a product outside the authorized workspace just like a missing product."""
        product = await reader.get_product(product_id)
        return ProductSummary(id=product.id, name=product.name)

    @router.post(
        "",
        dependencies=[operation("product.create")],
        status_code=201,
    )
    @raises(ProductNameTaken)
    async def create_product(body: ProductCreate, writer: WriteProducts) -> ProductSummary:
        """Create a product under the workspace write lock."""
        product_id = await writer.create_product(body.name, body.background)
        return ProductSummary(id=product_id, name=body.name)

    return router
