"""Product queries and writes scoped to the current workspace transaction."""

from uuid import UUID

from app.modules.identity.public import (
    IdentityConflict,
    PermissionDenied,
    Role,
    WorkspaceResourceNotFound,
)
from app.modules.products.contracts import (
    PRODUCT_ROLES,
    CardBackground,
    ProductIcon,
    ProductRole,
    ProductView,
)
from app.modules.products.entities import Product, ProductGrant, ProductGrantChange
from app.modules.products.exceptions import ProductNameTaken
from app.modules.workspaces.public import WorkspaceOperation, member_role
from app.platform.persistence import Reader, Writer
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert


class ProductReader(Reader):
    """Queries confined to a verified workspace."""

    def __init__(self, op: WorkspaceOperation) -> None:
        """Borrow the verified workspace transaction."""
        super().__init__(op.db)
        self._workspace = op.access.workspace_id

    async def list_products(self) -> list[Product]:
        """Order names case-insensitively with a stable tie breaker."""
        return await self._list(
            select(Product)
            .where(Product.workspace_id == self._workspace)
            .order_by(func.lower(Product.name), Product.id)
        )

    async def get_product(self, product_id: UUID) -> Product:
        """Conceal mismatched IDs using the same failure as an absent product."""
        return await self._required(
            select(Product).where(
                Product.workspace_id == self._workspace, Product.id == product_id
            ),
            WorkspaceResourceNotFound,
        )

    async def lock(self, product_id: UUID, *, read: bool) -> ProductView:
        """Return an immutable snapshot while retaining the root lock."""
        product = await self._required(
            select(Product)
            .where(Product.workspace_id == self._workspace, Product.id == product_id)
            .with_for_update(read=read),
            WorkspaceResourceNotFound,
        )
        return ProductView(product.id, product.name, product.icon, product.background)


class ProductWriter(Writer):
    """Atomic creation in an authorized workspace."""

    def __init__(self, op: WorkspaceOperation) -> None:
        """Borrow the verified workspace transaction."""
        super().__init__(op.db)
        self._workspace = op.access.workspace_id

    async def create_product(self, name: str, background: CardBackground) -> UUID:
        """Use the workspace name index to resolve concurrent duplicate inserts."""
        statement = (
            insert(Product)
            .values(workspace_id=self._workspace, name=name, background=background)
            .on_conflict_do_nothing(
                index_elements=[Product.workspace_id, func.lower(func.btrim(Product.name))]
            )
            .returning(Product.id)
        )
        product_id = await self._session.scalar(statement)
        if product_id is None:
            raise ProductNameTaken()
        return product_id


async def lock_product(op: WorkspaceOperation, product_id: UUID, *, read: bool) -> ProductView:
    """Hold the root lock until the explorer operation completes."""
    return await ProductReader(op).lock(product_id, read=read)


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


class GrantReader(Reader):
    """Read grants after resolving the product in this workspace."""

    def __init__(self, op: WorkspaceOperation, product: ProductView) -> None:
        """Borrow one verified operation and its locked product."""
        super().__init__(op.db)
        self.access = op.access
        self.product_id = product.id
        self._grants = select(ProductGrant).where(
            ProductGrant.workspace_id == self.access.workspace_id,
            ProductGrant.product_id == product.id,
        )

    async def assignments(self) -> list[ProductGrant]:
        """Only Owners may inspect other members' grants."""
        if self.access.role != Role.OWNER:
            raise PermissionDenied()
        return await self._list(self._grants.order_by(ProductGrant.member_id, ProductGrant.role))

    async def effective(self) -> list[ProductRole]:
        """Resolve the current actor's responsibilities in definition order."""
        if self.access.role == Role.OWNER:
            return list(PRODUCT_ROLES)
        if self.access.role != Role.EDITOR:
            return []
        rows = await self._list(
            self._grants.where(ProductGrant.member_id == self.access.account_id)
        )
        granted = {row.role for row in rows}
        return [role for role in PRODUCT_ROLES if role in granted]


class GrantWriter(GrantReader, Writer):
    """Change one assignment under the fresh Owner operation's workspace lock."""

    def __init__(self, op: WorkspaceOperation, product: ProductView) -> None:
        """Keep the operation for membership validation."""
        super().__init__(op, product)
        self._operation = op

    async def change(self, member_id: UUID, role: ProductRole, *, grant: bool) -> None:
        """Audit actual transitions atomically, leaving retries idempotent."""
        if self.access.role != Role.OWNER:
            raise PermissionDenied()
        target = await member_role(self._operation, member_id)
        if target is None:
            raise WorkspaceResourceNotFound()
        if grant and target != Role.EDITOR:
            raise IdentityConflict()
        current = await self._optional(
            self._grants.where(ProductGrant.member_id == member_id, ProductGrant.role == role)
        )
        if grant == (current is not None):
            return
        if current is None:
            self._add(
                ProductGrant(
                    workspace_id=self.access.workspace_id,
                    product_id=self.product_id,
                    member_id=member_id,
                    role=role,
                )
            )
        else:
            await self._delete(current)
        self._add(
            ProductGrantChange(
                workspace_id=self.access.workspace_id,
                product_id=self.product_id,
                member_id=member_id,
                role=role,
                actor_id=self.access.account_id,
                granted=grant,
            )
        )
