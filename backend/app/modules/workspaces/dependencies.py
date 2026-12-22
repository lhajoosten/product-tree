"""Function-scoped providers finalize database work before FastAPI sends a response."""

from collections.abc import AsyncGenerator, AsyncIterator, Callable
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from typing import Annotated
from uuid import UUID

from app.modules.authn.dependencies import Browser, Database, SessionToken
from app.modules.authn.public import (
    AuthenticationRequired,
    FreshAuthenticationRequired,
    verify_session,
)
from app.modules.authz.public import PermissionDenied, WorkspacePermission, permission_can_be_denied
from app.modules.workspaces import repositories
from app.modules.workspaces.access import workspace_operation
from app.modules.workspaces.events import record_workspace
from app.modules.workspaces.exceptions import WorkspaceResourceNotFound
from app.modules.workspaces.public import WorkspaceOperation
from app.modules.workspaces.services import JoinOperation
from app.platform.database import DatabaseError, DataIntegrityError, transaction
from app.platform.exceptions import ApplicationException, raises
from app.platform.http.database import RequestDatabase
from fastapi import Depends


async def _invitation_origin(config: Browser) -> str:
    return config.origin


type InvitationOrigin = Annotated[str, Depends(_invitation_origin)]


@raises(AuthenticationRequired)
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
        AuthenticationRequired,
        WorkspaceResourceNotFound,
    ]
    if permission_can_be_denied(permission):
        failures.append(PermissionDenied)
    if permission == "manage_members":
        failures.append(FreshAuthenticationRequired)

    @raises(*failures)
    async def provide(
        workspace_id: UUID, db: Database, token: SessionToken
    ) -> AsyncIterator[WorkspaceOperation]:
        async with workspace_operation(db, token, workspace_id, permission) as access:
            yield WorkspaceOperation(db, access)

    return provide


type Joining = Annotated[JoinOperation, Depends(_joining, scope="function")]
type OpenRead = Callable[[], AbstractAsyncContextManager[WorkspaceOperation]]


@raises(AuthenticationRequired, WorkspaceResourceNotFound, DatabaseError, DataIntegrityError)
async def _open_read(
    workspace_id: UUID, database: RequestDatabase, token: SessionToken
) -> OpenRead:
    """Give each read a fresh authorized transaction, even for concurrent tools."""

    @asynccontextmanager
    async def open_read() -> AsyncGenerator[WorkspaceOperation]:
        async with (
            database.sessions() as db,
            workspace_operation(db, token, workspace_id, "read_content") as access,
        ):
            yield WorkspaceOperation(db, access)

    return open_read


@raises(
    AuthenticationRequired,
    WorkspaceResourceNotFound,
    PermissionDenied,
    DatabaseError,
    DataIntegrityError,
)
async def _open_edit(
    workspace_id: UUID, database: RequestDatabase, token: SessionToken
) -> OpenRead:
    """Open a fresh authorized write transaction for each phase."""

    @asynccontextmanager
    async def open_edit() -> AsyncGenerator[WorkspaceOperation]:
        async with (
            database.sessions() as db,
            workspace_operation(db, token, workspace_id, "edit_content") as access,
        ):
            yield WorkspaceOperation(db, access)

    return open_edit


@raises(AuthenticationRequired, WorkspaceResourceNotFound, DatabaseError, DataIntegrityError)
async def open_member_write(
    workspace_id: UUID, database: RequestDatabase, token: SessionToken
) -> OpenRead:
    """Allow individual member operations while serializing membership changes."""

    @asynccontextmanager
    async def open_member_write() -> AsyncGenerator[WorkspaceOperation]:
        async with (
            database.sessions() as db,
            workspace_operation(
                db, token, workspace_id, "read_content", lock_workspace=True
            ) as access,
        ):
            yield WorkspaceOperation(db, access)

    return open_member_write


type OpenMemberWrite = Annotated[OpenRead, Depends(open_member_write)]


@raises(
    AuthenticationRequired,
    WorkspaceResourceNotFound,
    PermissionDenied,
    FreshAuthenticationRequired,
    DatabaseError,
    DataIntegrityError,
)
async def open_owner_write(
    workspace_id: UUID, database: RequestDatabase, token: SessionToken
) -> OpenRead:
    """Recheck fresh Owner authority under the workspace lock."""

    @asynccontextmanager
    async def open_owner() -> AsyncGenerator[WorkspaceOperation]:
        async with (
            database.sessions() as db,
            workspace_operation(db, token, workspace_id, "manage_members") as access,
        ):
            yield WorkspaceOperation(db, access)

    return open_owner


type OpenOwnerWrite = Annotated[OpenRead, Depends(open_owner_write)]


type OpenContentEdit = Annotated[OpenRead, Depends(_open_edit)]


type OpenContentRead = Annotated[OpenRead, Depends(_open_read)]


type ReadContent = Annotated[
    WorkspaceOperation, Depends(_authorized("read_content"), scope="function")
]
type EditContent = Annotated[
    WorkspaceOperation, Depends(_authorized("edit_content"), scope="function")
]
type ListMembers = Annotated[
    WorkspaceOperation, Depends(_authorized("list_members"), scope="function")
]
type ManageMembers = Annotated[
    WorkspaceOperation, Depends(_authorized("manage_members"), scope="function")
]


async def _read_workspace(op: ReadContent) -> repositories.WorkspaceReader:
    return repositories.WorkspaceReader(op)


type ReadWorkspace = Annotated[
    repositories.WorkspaceReader, Depends(_read_workspace, scope="function")
]


async def _edit_workspace(op: EditContent) -> repositories.WorkspaceWriter:
    return repositories.WorkspaceWriter(op)


type EditWorkspace = Annotated[
    repositories.WorkspaceWriter, Depends(_edit_workspace, scope="function")
]


async def _read_directory(op: ListMembers) -> repositories.MemberReader:
    return repositories.MemberReader(op)


type ReadDirectory = Annotated[
    repositories.MemberReader, Depends(_read_directory, scope="function")
]


async def _administer_members(op: ManageMembers) -> repositories.MemberWriter:
    return repositories.MemberWriter(op)


type AdministerMembers = Annotated[
    repositories.MemberWriter, Depends(_administer_members, scope="function")
]
