"""Products visible to current workspace members."""

from uuid import UUID

from app.modules.authn.dependencies import IdentityRoute
from app.modules.authz.public import PermissionDenied
from app.modules.identity.public import IdentityConflict
from app.modules.products import services
from app.modules.products.contracts import ProductRole
from app.modules.products.dependencies import (
    ManageGrants,
    ManagePolicy,
    OwnRoles,
    ReadGrants,
    ReadPolicy,
    ReadProducts,
    WriteProducts,
)
from app.modules.products.exceptions import PolicyChanged, ProductNameTaken
from app.modules.products.policy import PolicyVersion
from app.modules.products.schemas import Assignment, PolicyUpdate, ProductCreate, ProductSummary
from app.modules.workspaces.public import WorkspaceResourceNotFound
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
        return [ProductSummary.model_validate(row, from_attributes=True) for row in rows]

    @router.get("/{product_id}", dependencies=[operation("product.read")])
    @raises(WorkspaceResourceNotFound)
    async def get_product(product_id: UUID, reader: ReadProducts) -> ProductSummary:
        """Conceal a product outside the authorized workspace just like a missing product."""
        product = await reader.get_product(product_id)
        return ProductSummary.model_validate(product, from_attributes=True)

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

    @router.get("/{product_id}/roles/me", dependencies=[operation("product.roles.read")])
    @raises(WorkspaceResourceNotFound)
    async def my_roles(reader: OwnRoles) -> list[ProductRole]:
        """Show the current actor's effective responsibilities."""
        return await reader.effective()

    @router.get("/{product_id}/roles", dependencies=[operation("product.roles.list")])
    @raises(WorkspaceResourceNotFound, PermissionDenied)
    async def list_grants(reader: ReadGrants) -> list[Assignment]:
        """List explicit grants for Owner administration."""
        return [
            Assignment(member_id=row.member_id, role=row.role) for row in await reader.assignments()
        ]

    @router.put(
        "/{product_id}/roles/{member_id}/{role}",
        dependencies=[operation("product.roles.grant")],
        status_code=204,
    )
    @raises(WorkspaceResourceNotFound, PermissionDenied, IdentityConflict)
    async def grant_role(member_id: UUID, role: ProductRole, writer: ManageGrants) -> None:
        """Assign a responsibility to a current Editor."""
        await writer.change(member_id, role, grant=True)

    @router.delete(
        "/{product_id}/roles/{member_id}/{role}",
        dependencies=[operation("product.roles.revoke")],
        status_code=204,
    )
    @raises(WorkspaceResourceNotFound, PermissionDenied)
    async def revoke_role(member_id: UUID, role: ProductRole, writer: ManageGrants) -> None:
        """Remove an explicit assignment, including an inactive one."""
        await writer.change(member_id, role, grant=False)

    @router.get("/{product_id}/policy", dependencies=[operation("product.policy.read")])
    @raises(WorkspaceResourceNotFound)
    async def read_policy(policy: ReadPolicy) -> PolicyVersion:
        """Read the policy for drafts and new work."""
        return policy

    @router.post("/{product_id}/policy/preview", dependencies=[operation("product.policy.preview")])
    @raises(WorkspaceResourceNotFound, PermissionDenied, PolicyChanged)
    async def preview_policy(body: PolicyVersion, writer: ManagePolicy) -> list[UUID]:
        """Identify every unfinished PBI whose effective rules would change."""
        return await services.preview_policy(writer, body)

    @router.put("/{product_id}/policy", dependencies=[operation("product.policy.change")])
    @raises(WorkspaceResourceNotFound, PermissionDenied, PolicyChanged)
    async def save_policy(body: PolicyUpdate, writer: ManagePolicy) -> PolicyVersion:
        """Apply to new work unless the Owner confirms the entire affected set."""
        return await services.change_policy(writer, body, body.reason, body.affected)

    return router
