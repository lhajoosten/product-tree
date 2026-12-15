"""Read and update the product explorer within the workspace access boundary."""

from typing import assert_never
from uuid import UUID

from app.modules.identity.dependencies import IdentityRoute
from app.modules.identity.public import (
    AuthenticationRequired,
    PermissionDenied,
    RequestOriginRejected,
    WorkspaceResourceNotFound,
)
from app.modules.products.public import lock_product, set_background, set_icon
from app.modules.products.tree import mapping, repositories, services
from app.modules.products.tree.exceptions import (
    AssignmentChanged,
    BacklogChanged,
    SpecificationChanged,
    SprintConflict,
    SprintNameTaken,
)
from app.modules.products.tree.http_errors import tree_responses
from app.modules.products.tree.schemas import (
    BacklogSwap,
    Item,
    NewEpic,
    NewFeature,
    NewPbi,
    NewRelease,
    NewSprint,
    PlanEpic,
    PlanFeature,
    ReleaseAssignment,
    SetBackground,
    SetIcon,
    Specification,
    SpecificationEdit,
    SprintAssignment,
    TaskEdit,
    TreeChange,
    TreeSnapshot,
)
from app.modules.workspaces.dependencies import EditContent, ReadContent
from app.platform.http.observability import operation
from fastapi import APIRouter

router = APIRouter(
    prefix="/workspaces/{workspace_id}/products/{product_id}/tree",
    tags=["Products"],
    route_class=IdentityRoute,
)
_RESOURCE = (AuthenticationRequired, WorkspaceResourceNotFound)


@router.get(
    "",
    dependencies=[operation("tree.read")],
    responses=tree_responses(*_RESOURCE, validation=True),
)
async def read_tree(product_id: UUID, op: ReadContent) -> TreeSnapshot:
    """Read the authorized product's structure and release membership."""
    product = await lock_product(op, product_id, read=True)
    return mapping.snapshot(product, await repositories.snapshot(op.db, product.id))


@router.post(
    "",
    dependencies=[operation("tree.change")],
    responses=tree_responses(*_RESOURCE, PermissionDenied, RequestOriginRejected, validation=True),
)
async def change_tree(product_id: UUID, body: TreeChange, op: EditContent) -> Item:
    """Change one branch atomically and return the affected identity."""
    product = await lock_product(op, product_id, read=False)
    db = op.db
    match body:
        case SetBackground():
            await set_background(op, product.id, body.background)
            return Item.model_validate(product)
        case SetIcon():
            await set_icon(op, product.id, body.icon)
            return Item.model_validate(product)
        case NewRelease():
            row = await services.create_release(db, product.id, body.name)
        case NewEpic():
            row = await services.create_epic(db, product.id, body.name, body.release_id)
        case NewFeature():
            row = await services.create_feature(
                db, product.id, body.name, body.epic_id, body.release_id
            )
        case NewPbi():
            row = await services.create_pbi(
                db, product.id, body.name, body.feature_id, body.release_id
            )
        case PlanEpic():
            row = await services.plan_epic(db, product.id, body.epic_id, body.release_id)
        case PlanFeature():
            row = await services.plan_feature(db, product.id, body.feature_id, body.release_id)
        case _:
            assert_never(body)
    return Item.model_validate(row)


@router.put(
    "/pbis/{pbi_id}/release",
    status_code=204,
    dependencies=[operation("tree.assign_release")],
    responses=tree_responses(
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
    product = await lock_product(op, product_id, read=False)
    await services.assign_release(
        db, product.id, pbi_id, body.expected_release_id, body.release_id, op.access.account_id
    )


@router.put(
    "/backlog",
    status_code=204,
    dependencies=[operation("tree.reorder")],
    responses=tree_responses(
        *_RESOURCE, PermissionDenied, RequestOriginRejected, BacklogChanged, validation=True
    ),
)
async def reorder_backlog(product_id: UUID, body: BacklogSwap, op: EditContent) -> None:
    """Swap two product backlog positions, preserving scheduling and ownership."""
    db = op.db
    product = await lock_product(op, product_id, read=False)
    await services.swap_priority(
        db, product.id, mapping.position(body.item), mapping.position(body.neighbor)
    )


@router.get(
    "/pbis/{pbi_id}/specification",
    dependencies=[operation("tree.specification")],
    responses=tree_responses(*_RESOURCE, validation=True),
)
async def get_specification(product_id: UUID, pbi_id: UUID, op: ReadContent) -> Specification:
    """Read the PBI's draft, criteria and optional tasks."""
    product = await lock_product(op, product_id, read=True)
    return mapping.specification(await repositories.read_specification(op.db, product.id, pbi_id))


@router.put(
    "/pbis/{pbi_id}/specification",
    dependencies=[operation("tree.edit_specification")],
    responses=tree_responses(
        *_RESOURCE, PermissionDenied, RequestOriginRejected, SpecificationChanged, validation=True
    ),
)
async def edit_specification(
    product_id: UUID, pbi_id: UUID, body: SpecificationEdit | TaskEdit, op: EditContent
) -> Specification:
    """Edit the specification or one task at the reviewed revision."""
    product = await lock_product(op, product_id, read=False)
    rows = await services.save_specification(
        op.db, product.id, pbi_id, body.revision, mapping.specification_change(body)
    )
    return mapping.specification(rows)


@router.post(
    "/sprints",
    dependencies=[operation("tree.create_sprint")],
    responses=tree_responses(
        *_RESOURCE, PermissionDenied, RequestOriginRejected, SprintNameTaken, validation=True
    ),
)
async def plan_sprint(product_id: UUID, body: NewSprint, op: EditContent) -> Item:
    """Create an empty sprint for this product."""
    product = await lock_product(op, product_id, read=False)
    return Item.model_validate(await services.create_sprint(op.db, product.id, body.name))


@router.put(
    "/pbis/{pbi_id}/sprint",
    status_code=204,
    dependencies=[operation("tree.assign_sprint")],
    responses=tree_responses(
        *_RESOURCE, PermissionDenied, RequestOriginRejected, SprintConflict, validation=True
    ),
)
async def plan_pbi(product_id: UUID, pbi_id: UUID, body: SprintAssignment, op: EditContent) -> None:
    """Include or remove one PBI without changing release or backlog position."""
    product = await lock_product(op, product_id, read=False)
    await services.assign_sprint(op.db, product.id, pbi_id, body.sprint_id, body.included)
