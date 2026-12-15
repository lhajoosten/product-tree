"""Read and update the product explorer within the workspace access boundary."""

from uuid import UUID

from app.api.product_errors import product_responses
from app.modules.identity.dependencies import Database, IdentityRoute, SessionToken
from app.modules.identity.public import (
    AuthenticationRequired,
    PermissionDenied,
    RequestOriginRejected,
    WorkspaceResourceNotFound,
)
from app.platform.http.observability import operation
from app.products import AssignmentChanged, BacklogChanged, Product
from app.schemas.tree import BacklogSwap, Item, ReleaseAssignment, TreeChange, TreeSnapshot
from app.tree import apply_change, assign_release, snapshot, swap_priority
from app.workspaces.access import WorkspacePermission, workspace_operation
from fastapi import APIRouter
from sqlalchemy import select

router = APIRouter(
    prefix="/workspaces/{workspace_id}/products/{product_id}/tree",
    tags=["Products"],
    route_class=IdentityRoute,
)
_RESOURCE = (AuthenticationRequired, WorkspaceResourceNotFound)


async def _product(db: Database, workspace_id: UUID, product_id: UUID, *, read: bool) -> Product:
    row = await db.scalar(
        select(Product)
        .where(Product.workspace_id == workspace_id, Product.id == product_id)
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
async def read_tree(
    workspace_id: UUID, product_id: UUID, db: Database, token: SessionToken
) -> TreeSnapshot:
    """Read the authorized product's structure and release membership."""
    async with workspace_operation(db, token, workspace_id, WorkspacePermission.READ_CONTENT):
        return await snapshot(db, await _product(db, workspace_id, product_id, read=True))


@router.post(
    "",
    dependencies=[operation("tree.change")],
    responses=product_responses(
        *_RESOURCE, PermissionDenied, RequestOriginRejected, validation=True
    ),
)
async def change_tree(
    workspace_id: UUID, product_id: UUID, body: TreeChange, db: Database, token: SessionToken
) -> Item:
    """Change one branch atomically and return the affected identity."""
    async with workspace_operation(db, token, workspace_id, WorkspacePermission.EDIT_CONTENT):
        return await apply_change(
            db, await _product(db, workspace_id, product_id, read=False), body
        )


@router.put(
    "/pbis/{pbi_id}/release",
    status_code=204,
    dependencies=[operation("tree.assign_release")],
    responses=product_responses(
        *_RESOURCE, PermissionDenied, RequestOriginRejected, AssignmentChanged, validation=True
    ),
)
async def reschedule_pbi(
    workspace_id: UUID,
    product_id: UUID,
    pbi_id: UUID,
    body: ReleaseAssignment,
    db: Database,
    token: SessionToken,
) -> None:
    """Update only the current planning assignment and its destination scope."""
    async with workspace_operation(
        db, token, workspace_id, WorkspacePermission.EDIT_CONTENT
    ) as access:
        product = await _product(db, workspace_id, product_id, read=False)
        await assign_release(db, product.id, pbi_id, body, access.account_id)


@router.put(
    "/backlog",
    status_code=204,
    dependencies=[operation("tree.reorder")],
    responses=product_responses(
        *_RESOURCE, PermissionDenied, RequestOriginRejected, BacklogChanged, validation=True
    ),
)
async def reorder_backlog(
    workspace_id: UUID, product_id: UUID, body: BacklogSwap, db: Database, token: SessionToken
) -> None:
    """Swap two product backlog positions, preserving scheduling and ownership."""
    async with workspace_operation(db, token, workspace_id, WorkspacePermission.EDIT_CONTENT):
        product = await _product(db, workspace_id, product_id, read=False)
        await swap_priority(db, product.id, body)
