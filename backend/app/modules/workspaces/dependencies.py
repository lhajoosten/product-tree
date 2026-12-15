"""Function-scoped providers finalize database work before FastAPI sends a response."""

from collections.abc import AsyncIterator, Callable
from typing import Annotated
from uuid import UUID

from app.modules.identity.dependencies import Database, SessionToken
from app.modules.identity.public import (
    AuthenticationRequired,
    FreshAuthenticationRequired,
    PermissionDenied,
    WorkspaceResourceNotFound,
    verify_session,
)
from app.modules.workspaces.access import (
    WorkspacePermission,
    permission_can_be_denied,
    workspace_operation,
)
from app.modules.workspaces.events import record_workspace
from app.modules.workspaces.public import WorkspaceOperation
from app.modules.workspaces.services import JoinOperation
from app.platform.database import DatabaseError, DataIntegrityError, transaction
from app.platform.exceptions import ApplicationException, raises
from fastapi import Depends


async def _joining(db: Database, token: SessionToken) -> AsyncIterator[JoinOperation]:
    async with transaction(db):
        account = await verify_session(db, token)
        op = JoinOperation(db, account.id)
        yield op
    if op.joined is not None:
        record_workspace(*op.joined)


def _authorized(
    permission: WorkspacePermission,
) -> Callable[[UUID, Database, SessionToken], AsyncIterator[WorkspaceOperation]]:
    failures: list[type[ApplicationException]] = [
        DatabaseError,
        DataIntegrityError,
        AuthenticationRequired,
        WorkspaceResourceNotFound,
    ]
    if permission_can_be_denied(permission):
        failures.append(PermissionDenied)
    if permission == WorkspacePermission.MANAGE_MEMBERS:
        failures.append(FreshAuthenticationRequired)

    @raises(*failures)
    async def provide(
        workspace_id: UUID, db: Database, token: SessionToken
    ) -> AsyncIterator[WorkspaceOperation]:
        async with workspace_operation(db, token, workspace_id, permission) as access:
            yield WorkspaceOperation(db, access)

    return provide


type Joining = Annotated[JoinOperation, Depends(_joining, scope="function")]
type ReadContent = Annotated[
    WorkspaceOperation, Depends(_authorized(WorkspacePermission.READ_CONTENT), scope="function")
]
type EditContent = Annotated[
    WorkspaceOperation, Depends(_authorized(WorkspacePermission.EDIT_CONTENT), scope="function")
]
type ListMembers = Annotated[
    WorkspaceOperation, Depends(_authorized(WorkspacePermission.LIST_MEMBERS), scope="function")
]
type ManageMembers = Annotated[
    WorkspaceOperation, Depends(_authorized(WorkspacePermission.MANAGE_MEMBERS), scope="function")
]
