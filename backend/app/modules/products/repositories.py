"""Product queries and writes scoped to the current workspace transaction."""

from uuid import UUID

from app.modules.authz.public import PermissionDenied
from app.modules.identity.public import IdentityConflict
from app.modules.products.contracts import (
    PRODUCT_ROLES,
    CardBackground,
    ProductIcon,
    ProductRole,
    ProductView,
)
from app.modules.products.entities import (
    PinnedPolicy,
    PolicyChange,
    Product,
    ProductGrant,
    ProductGrantChange,
)
from app.modules.products.exceptions import ProductNameTaken
from app.modules.products.policy import DEFAULT_POLICY, EstimateRule, PolicyVersion, ProductPolicy
from app.modules.workspaces.public import WorkspaceOperation, WorkspaceResourceNotFound, member_role
from app.platform.persistence import Reader, Writer, translate_unique
from sqlalchemy import ColumnElement, func, select, update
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
            .where(Product.retirement_id.is_(None), Product.workspace_id == self._workspace)
            .order_by(func.lower(Product.name), Product.id)
        )

    async def get_product(self, product_id: UUID) -> Product:
        """Conceal mismatched IDs using the same failure as an absent product."""
        return await self._required(
            select(Product).where(
                Product.retirement_id.is_(None),
                Product.workspace_id == self._workspace,
                Product.id == product_id,
            ),
            WorkspaceResourceNotFound,
        )

    async def lock(self, product_id: UUID, *, read: bool) -> ProductView:
        """Return an immutable snapshot while retaining the root lock."""
        product = await self._required(
            select(Product)
            .where(
                Product.retirement_id.is_(None),
                Product.workspace_id == self._workspace,
                Product.id == product_id,
            )
            .with_for_update(read=read),
            WorkspaceResourceNotFound,
        )
        return ProductView(
            product.id,
            product.name,
            product.icon,
            product.background,
            product.purpose,
            product.objective,
        )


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


def active_product(workspace_id: UUID, product_id: UUID) -> ColumnElement[bool]:
    """Build an atomic predicate for an active product in its workspace."""
    return (
        select(Product.id)
        .where(
            Product.workspace_id == workspace_id,
            Product.id == product_id,
            Product.retirement_id.is_(None),
        )
        .exists()
    )


async def lock_product(op: WorkspaceOperation, product_id: UUID, *, read: bool) -> ProductView:
    """Hold the root lock until the explorer operation completes."""
    return await ProductReader(op).lock(product_id, read=read)


async def recovery_products(op: WorkspaceOperation) -> dict[UUID, UUID | None]:
    """Active products and, for Owners only, each hidden root's recovery identity."""
    statement = select(Product.id, Product.retirement_id).where(
        Product.workspace_id == op.access.workspace_id
    )
    if op.access.role != "owner":
        statement = statement.where(Product.retirement_id.is_(None))
    return dict((await op.db.execute(statement)).tuples().all())


async def restore_product(op: WorkspaceOperation, product_id: UUID, record: UUID) -> None:
    """Compare the original retirement under the current workspace lock."""
    if op.access.role != "owner":
        raise WorkspaceResourceNotFound()
    row = await op.db.scalar(
        update(Product)
        .where(
            Product.workspace_id == op.access.workspace_id,
            Product.id == product_id,
            Product.retirement_id == record,
        )
        .values(retirement_id=None)
        .returning(Product.id)
    )
    if row is None:
        raise WorkspaceResourceNotFound()


async def retire_product(op: WorkspaceOperation, product_id: UUID, record: UUID) -> None:
    """Hide the locked root without modifying independent descendant retirements."""
    if op.access.role != "owner":
        raise PermissionDenied()
    await op.db.execute(
        update(Product)
        .where(Product.workspace_id == op.access.workspace_id, Product.id == product_id)
        .values(retirement_id=record)
    )


async def rename_product(op: WorkspaceOperation, product_id: UUID, name: str) -> None:
    """Apply the workspace uniqueness rule to the locked product."""
    with translate_unique("uq_products_workspace_name", ProductNameTaken):
        await op.db.execute(
            update(Product)
            .where(Product.workspace_id == op.access.workspace_id, Product.id == product_id)
            .values(name=name)
        )


async def describe_product(
    op: WorkspaceOperation, product_id: UUID, *, purpose: str | None, objective: str | None
) -> None:
    """Use the current pair from the locked product."""
    await op.db.execute(
        update(Product)
        .where(Product.workspace_id == op.access.workspace_id, Product.id == product_id)
        .values(purpose=purpose, objective=objective)
    )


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
        if self.access.role != "owner":
            raise PermissionDenied()
        return await self._list(self._grants.order_by(ProductGrant.member_id, ProductGrant.role))

    async def effective(self) -> list[ProductRole]:
        """Resolve the current actor's responsibilities in definition order."""
        if self.access.role == "owner":
            return list(PRODUCT_ROLES)
        if self.access.role != "editor":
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
        if self.access.role != "owner":
            raise PermissionDenied()
        target = await member_role(self._operation, member_id)
        if target is None:
            raise WorkspaceResourceNotFound()
        if grant and target != "editor":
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


async def current_policy(op: WorkspaceOperation, product_id: UUID) -> PolicyVersion:
    """Read the latest revision of the already locked product."""
    row = await op.db.scalar(
        select(PolicyChange)
        .where(PolicyChange.product_id == product_id)
        .order_by(PolicyChange.revision.desc())
        .limit(1)
    )
    if row is None:
        return PolicyVersion(revision=0, rules=DEFAULT_POLICY)
    return PolicyVersion(revision=row.revision, rules=ProductPolicy.model_validate(row.rules))


class PolicyWriter(Writer):
    """Policy changes share the workspace and product locks with planning writes."""

    def __init__(self, op: WorkspaceOperation, product: ProductView) -> None:
        """Accept only a current Owner."""
        super().__init__(op.db)
        if op.access.role != "owner":
            raise PermissionDenied()
        self._op = op
        self.product_id = product.id

    async def current(self) -> PolicyVersion:
        """Read the revision protected by the lock."""
        return await current_policy(self._op, self.product_id)

    async def unfinished(self) -> list[PinnedPolicy]:
        """Only started, unfinished work can receive a change."""
        return await self._list(
            select(PinnedPolicy)
            .where(PinnedPolicy.product_id == self.product_id, PinnedPolicy.finished.is_(False))
            .order_by(PinnedPolicy.pbi_id)
        )

    def record(
        self, version: PolicyVersion, reason: str | None, affected: list[UUID] | None
    ) -> None:
        """Keep the original scope even if work later completes."""
        self._add(
            PolicyChange(
                product_id=self.product_id,
                revision=version.revision,
                rules=version.rules.model_dump(),
                actor_id=self._op.access.account_id,
                reason=reason,
                apply_unfinished=affected is not None,
                affected=affected or [],
            )
        )


async def estimate_rules(
    op: WorkspaceOperation, product_id: UUID, pbi_id: UUID | None = None
) -> tuple[EstimateRule, dict[UUID, EstimateRule]]:
    """Read pinned exceptions in one query even when displaying the entire backlog."""
    current = await current_policy(op, product_id)
    query = select(PinnedPolicy).where(PinnedPolicy.product_id == product_id)
    if pbi_id is not None:
        query = query.where(PinnedPolicy.pbi_id == pbi_id)
    pins = await op.db.scalars(query)
    return current.rules.estimate, {
        pin.pbi_id: ProductPolicy.model_validate(pin.rules).estimate for pin in pins
    }


async def pinned_policy(op: WorkspaceOperation, product_id: UUID, pbi_id: UUID) -> PinnedPolicy:
    """A work assessment cannot fall back to today's policy if the pin is missing."""
    row = await op.db.get(PinnedPolicy, (product_id, pbi_id))
    if row is None:
        raise WorkspaceResourceNotFound()
    return row


async def pin_policy(
    op: WorkspaceOperation, product_id: UUID, pbi_id: UUID, *, estimated: bool, criteria: bool
) -> int:
    """Pin only at first start, using facts resolved by the tree under the same lock."""
    existing = await op.db.get(PinnedPolicy, (product_id, pbi_id))
    if existing is not None:
        return existing.start_revision
    version = await current_policy(op, product_id)
    version.rules.require_start(estimated=estimated, criteria=criteria)
    op.db.add(
        PinnedPolicy(
            product_id=product_id,
            pbi_id=pbi_id,
            start_revision=version.revision,
            rules=version.rules.model_dump(),
        )
    )
    await op.db.flush()
    return version.revision


async def execution_policy(op: WorkspaceOperation, product_id: UUID, pbi_id: UUID) -> ProductPolicy:
    """Resolve the effective rules without exposing a mutable policy row."""
    pin = await op.db.get(PinnedPolicy, (product_id, pbi_id))
    return (
        ProductPolicy.model_validate(pin.rules)
        if pin
        else (await current_policy(op, product_id)).rules
    )
