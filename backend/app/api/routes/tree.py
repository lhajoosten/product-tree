"""Read and update the product explorer within the workspace access boundary."""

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
from app.modules.workspaces.public import WorkspaceOperation
from app.platform.http.observability import operation
from app.products import (
    AssignmentChanged,
    BacklogChanged,
    Product,
    SpecificationChanged,
    SprintConflict,
    SprintNameTaken,
)
from app.schemas.specification import Specification, SpecificationEdit, TaskEdit
from app.schemas.tree import (
    BacklogSwap,
    Item,
    NewSprint,
    ReleaseAssignment,
    SprintAssignment,
    TreeChange,
    TreeSnapshot,
)
from app.specifications import read_specification, save_specification
from app.tree import (
    apply_change,
    assign_release,
    assign_sprint,
    create_sprint,
    snapshot,
    swap_priority,
)
from fastapi import APIRouter
from sqlalchemy import select

router = APIRouter(
    prefix="/workspaces/{workspace_id}/products/{product_id}/tree",
    tags=["Products"],
    route_class=IdentityRoute,
)
_RESOURCE = (AuthenticationRequired, WorkspaceResourceNotFound)


async def _product(op: WorkspaceOperation, product_id: UUID, *, read: bool) -> Product:
    row = await op.db.scalar(
        select(Product)
        .where(Product.workspace_id == op.access.workspace_id, Product.id == product_id)
        .with_for_update(read=read)
    )
    if row is None:
        raise WorkspaceResourceNotFound()
    return row


@router.get(
    "",
    dependencies=[operation("tree.read")],
    responses=product_responses(*_RESOURCE, validation=True),
)
async def read_tree(product_id: UUID, op: ReadContent) -> TreeSnapshot:
    """Read the authorized product's structure and release membership."""
    db = op.db
    return await snapshot(db, await _product(op, product_id, read=True))


@router.post(
    "",
    dependencies=[operation("tree.change")],
    responses=product_responses(
        *_RESOURCE, PermissionDenied, RequestOriginRejected, validation=True
    ),
)
async def change_tree(product_id: UUID, body: TreeChange, op: EditContent) -> Item:
    """Change one branch atomically and return the affected identity."""
    db = op.db
    return await apply_change(db, await _product(op, product_id, read=False), body)


@router.put(
    "/pbis/{pbi_id}/release",
    status_code=204,
    dependencies=[operation("tree.assign_release")],
    responses=product_responses(
        *_RESOURCE, PermissionDenied, RequestOriginRejected, AssignmentChanged, validation=True
    ),
)
async def reschedule_pbi(
    product_id: UUID,
    pbi_id: UUID,
    body: ReleaseAssignment,
    op: EditContent,
) -> None:
    """Update only the current planning assignment and its destination scope."""
    db = op.db
    product = await _product(op, product_id, read=False)
    await assign_release(db, product.id, pbi_id, body, op.access.account_id)


@router.put(
    "/backlog",
    status_code=204,
    dependencies=[operation("tree.reorder")],
    responses=product_responses(
        *_RESOURCE, PermissionDenied, RequestOriginRejected, BacklogChanged, validation=True
    ),
)
async def reorder_backlog(product_id: UUID, body: BacklogSwap, op: EditContent) -> None:
    """Swap two product backlog positions, preserving scheduling and ownership."""
    db = op.db
    product = await _product(op, product_id, read=False)
    await swap_priority(db, product.id, body)


@router.get(
    "/pbis/{pbi_id}/specification",
    dependencies=[operation("tree.specification")],
    responses=product_responses(*_RESOURCE, validation=True),
)
async def get_specification(product_id: UUID, pbi_id: UUID, op: ReadContent) -> Specification:
    """Read the PBI's draft, criteria and optional tasks."""
    product = await _product(op, product_id, read=True)
    return await read_specification(op.db, product.id, pbi_id)


@router.put(
    "/pbis/{pbi_id}/specification",
    dependencies=[operation("tree.edit_specification")],
    responses=product_responses(
        *_RESOURCE, PermissionDenied, RequestOriginRejected, SpecificationChanged, validation=True
    ),
)
async def edit_specification(
    product_id: UUID, pbi_id: UUID, body: SpecificationEdit | TaskEdit, op: EditContent
) -> Specification:
    """Edit the specification or one task at the reviewed revision."""
    product = await _product(op, product_id, read=False)
    return await save_specification(op.db, product.id, pbi_id, body)


@router.post(
    "/sprints",
    dependencies=[operation("tree.create_sprint")],
    responses=product_responses(
        *_RESOURCE, PermissionDenied, RequestOriginRejected, SprintNameTaken, validation=True
    ),
)
async def plan_sprint(product_id: UUID, body: NewSprint, op: EditContent) -> Item:
    """Create an empty sprint for this product."""
    product = await _product(op, product_id, read=False)
    return await create_sprint(op.db, product.id, body.name)


@router.put(
    "/pbis/{pbi_id}/sprint",
    status_code=204,
    dependencies=[operation("tree.assign_sprint")],
    responses=product_responses(
        *_RESOURCE, PermissionDenied, RequestOriginRejected, SprintConflict, validation=True
    ),
)
async def plan_pbi(product_id: UUID, pbi_id: UUID, body: SprintAssignment, op: EditContent) -> None:
    """Include or remove one PBI without changing release or backlog position."""
    product = await _product(op, product_id, read=False)
    await assign_sprint(op.db, product.id, pbi_id, body)
