"""Durable connection state for a future trusted GitHub App flow.

There are no HTTP routes. Callers must obtain asserted facts from trusted
installation and user-authorization verification, never from request bodies.
"""

from typing import Annotated
from uuid import UUID, uuid4

from app.modules.authz.public import PermissionDenied
from app.modules.products.public import active_product, lock_product
from app.modules.products.tree.entities import (
    GitHubAuthorization,
    GitHubConnection,
    GitHubCredentialReference,
)
from app.modules.products.tree.github_read import Connection, UserAuthorization
from app.modules.workspaces.public import (
    WorkspaceOperation,
    WorkspaceResourceNotFound,
    member_exists,
    member_role,
)
from app.platform.exceptions import ConflictException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import select


class ConnectionChanged(ConflictException):
    """The selected connection changed after verification."""

    code = "github_connection_changed"
    message = "The GitHub connection changed. Verify it again."


class AuthorizationChanged(ConflictException):
    """The user's authorization changed after verification."""

    code = "github_authorization_changed"
    message = "The GitHub authorization changed. Verify it again."


class VerifiedRepository(BaseModel):
    """Facts established by a trusted installation verifier, not client input."""

    model_config = ConfigDict(frozen=True, strict=True, extra="forbid", hide_input_in_errors=True)
    workspace_id: UUID
    product_id: UUID
    expected_revision: UUID | None = None
    app_id: int = Field(gt=0, lt=2**63)
    installation_id: int = Field(gt=0, lt=2**63)
    repository_id: int = Field(gt=0, lt=2**63)
    owner: Annotated[
        str, StringConstraints(min_length=1, max_length=100, pattern=r"^[A-Za-z0-9_.-]+$")
    ]
    repository: Annotated[
        str, StringConstraints(min_length=1, max_length=100, pattern=r"^[A-Za-z0-9_.-]+$")
    ]


class VerifiedUserAuthorization(BaseModel):
    """Facts established by a future trusted user-consent and credential service."""

    model_config = ConfigDict(frozen=True, strict=True, extra="forbid", hide_input_in_errors=True)
    workspace_id: UUID
    product_id: UUID
    account_id: UUID
    expected_revision: UUID | None = None
    app_id: int = Field(gt=0, lt=2**63)
    installation_id: int = Field(gt=0, lt=2**63)
    connection_revision: UUID
    github_user_id: int = Field(gt=0, lt=2**63)
    credential_ref: UUID = Field(repr=False)


def _owner(op: WorkspaceOperation) -> None:
    if op.access.role != "owner":
        raise PermissionDenied()


async def connection_revision(op: WorkspaceOperation, product_id: UUID) -> UUID | None:
    """Let the current Owner review the revision even while disconnected."""
    _owner(op)
    await lock_product(op, product_id, read=True)
    if await member_role(op, op.access.account_id) != "owner":
        raise PermissionDenied()
    return await op.db.scalar(
        select(GitHubConnection.revision).where(
            GitHubConnection.workspace_id == op.access.workspace_id,
            GitHubConnection.product_id == product_id,
        )
    )


async def authorization_revision(op: WorkspaceOperation, product_id: UUID) -> UUID | None:
    """Let a current member review only their own authorization revision."""
    await lock_product(op, product_id, read=True)
    if await member_role(op, op.access.account_id) is None:
        raise WorkspaceResourceNotFound()
    return await op.db.scalar(
        select(GitHubAuthorization.revision).where(
            GitHubAuthorization.workspace_id == op.access.workspace_id,
            GitHubAuthorization.product_id == product_id,
            GitHubAuthorization.account_id == op.access.account_id,
        )
    )


async def connect(op: WorkspaceOperation, product_id: UUID, verified: VerifiedRepository) -> None:
    """Select a verified repository under a fresh Owner workspace operation."""
    _owner(op)
    await lock_product(op, product_id, read=False)
    if await member_role(op, op.access.account_id) != "owner":
        raise PermissionDenied()
    if (verified.workspace_id, verified.product_id) != (op.access.workspace_id, product_id):
        raise WorkspaceResourceNotFound()
    if verified.owner in {".", ".."} or verified.repository in {".", ".."}:
        raise WorkspaceResourceNotFound()
    key = (op.access.workspace_id, product_id)
    row = await op.db.get(GitHubConnection, key, populate_existing=True)
    selection = (
        verified.app_id,
        verified.installation_id,
        verified.repository_id,
        verified.owner,
        verified.repository,
    )
    if row is None:
        if verified.expected_revision is not None:
            raise ConnectionChanged()
        op.db.add(
            GitHubConnection(
                workspace_id=key[0],
                product_id=product_id,
                app_id=verified.app_id,
                installation_id=verified.installation_id,
                repository_id=verified.repository_id,
                owner=verified.owner,
                repository=verified.repository,
                revision=uuid4(),
                active=True,
            )
        )
        return
    if (
        row.active
        and (row.app_id, row.installation_id, row.repository_id, row.owner, row.repository)
        == selection
    ):
        return
    if verified.expected_revision != row.revision:
        raise ConnectionChanged()
    row.app_id, row.installation_id, row.repository_id, row.owner, row.repository = selection
    row.revision = uuid4()
    row.active = True


async def disconnect(
    op: WorkspaceOperation, product_id: UUID, expected_revision: UUID | None
) -> None:
    """Disable the selection and invalidate all grants without deleting references."""
    _owner(op)
    await lock_product(op, product_id, read=False)
    if await member_role(op, op.access.account_id) != "owner":
        raise PermissionDenied()
    row = await op.db.get(
        GitHubConnection, (op.access.workspace_id, product_id), populate_existing=True
    )
    if row is None or not row.active:
        return
    if row.revision != expected_revision:
        raise ConnectionChanged()
    row.active = False
    row.revision = uuid4()


async def _verified_connection(
    op: WorkspaceOperation, product_id: UUID, verified: VerifiedUserAuthorization
) -> GitHubConnection:
    await lock_product(op, product_id, read=False)
    workspace, account = op.access.workspace_id, op.access.account_id
    if (verified.workspace_id, verified.product_id, verified.account_id) != (
        workspace,
        product_id,
        account,
    ):
        raise WorkspaceResourceNotFound()
    if await member_role(op, account) is None:
        raise WorkspaceResourceNotFound()
    connection = await op.db.get(GitHubConnection, (workspace, product_id), populate_existing=True)
    if connection is None or not connection.active:
        raise WorkspaceResourceNotFound()
    if (verified.app_id, verified.installation_id, verified.connection_revision) != (
        connection.app_id,
        connection.installation_id,
        connection.revision,
    ):
        raise WorkspaceResourceNotFound()
    return connection


async def authorize(
    op: WorkspaceOperation, product_id: UUID, verified: VerifiedUserAuthorization
) -> None:
    """Attach only the caller's verified user grant to the current selection."""
    connection = await _verified_connection(op, product_id, verified)
    workspace, account = op.access.workspace_id, op.access.account_id
    row = await op.db.get(
        GitHubAuthorization, (workspace, product_id, account), populate_existing=True
    )
    if (
        row is not None
        and row.active
        and (row.connection_revision, row.github_user_id, row.credential_ref)
        == (connection.revision, verified.github_user_id, verified.credential_ref)
    ):
        return
    if row is None:
        if verified.expected_revision is not None:
            raise AuthorizationChanged()
    elif verified.expected_revision != row.revision:
        raise AuthorizationChanged()
    if await op.db.get(GitHubCredentialReference, verified.credential_ref) is not None:
        raise AuthorizationChanged()
    new_revision = uuid4()
    op.db.add(
        GitHubCredentialReference(
            reference=verified.credential_ref,
            workspace_id=workspace,
            product_id=product_id,
            account_id=account,
            authorization_revision=new_revision,
        )
    )
    await op.db.flush()
    if row is None:
        op.db.add(
            GitHubAuthorization(
                workspace_id=workspace,
                product_id=product_id,
                account_id=account,
                connection_revision=connection.revision,
                github_user_id=verified.github_user_id,
                credential_ref=verified.credential_ref,
                revision=new_revision,
                active=True,
            )
        )
        return
    row.connection_revision = connection.revision
    row.github_user_id = verified.github_user_id
    row.credential_ref = verified.credential_ref
    row.revision = new_revision
    row.active = True


async def revoke(op: WorkspaceOperation, product_id: UUID, expected_revision: UUID | None) -> None:
    """Invalidate the caller's own authorization without exposing its reference."""
    await lock_product(op, product_id, read=False)
    account = op.access.account_id
    if await member_role(op, account) is None:
        raise WorkspaceResourceNotFound()
    row = await op.db.get(
        GitHubAuthorization, (op.access.workspace_id, product_id, account), populate_existing=True
    )
    if row is None or not row.active:
        return
    if row.revision != expected_revision:
        raise AuthorizationChanged()
    row.active = False
    row.revision = uuid4()


class ConnectionReader:
    """Read current scoped facts from the caller's authenticated transaction."""

    def __init__(self, op: WorkspaceOperation, product_id: UUID) -> None:
        """Bind the reader to one product and one verified account."""
        self._op = op
        self._product_id = product_id

    async def current(self, workspace_id: UUID, product_id: UUID) -> Connection | None:
        """Return only active connection data while membership remains current."""
        if (workspace_id, product_id) != (self._op.access.workspace_id, self._product_id):
            return None
        row = (
            await self._op.db.execute(
                select(
                    GitHubConnection.workspace_id,
                    GitHubConnection.product_id,
                    GitHubConnection.app_id,
                    GitHubConnection.installation_id,
                    GitHubConnection.repository_id,
                    GitHubConnection.owner,
                    GitHubConnection.repository,
                    GitHubConnection.revision,
                ).where(
                    GitHubConnection.workspace_id == workspace_id,
                    GitHubConnection.product_id == product_id,
                    GitHubConnection.active.is_(True),
                    member_exists(workspace_id, self._op.access.account_id),
                    active_product(workspace_id, product_id),
                )
            )
        ).one_or_none()
        if row is None:
            return None
        return Connection(*row)


class AuthorizationReader:
    """Read only the bound account's current user authorization."""

    def __init__(self, op: WorkspaceOperation, product_id: UUID) -> None:
        """Bind the reader to the verified actor and product."""
        self._op = op
        self._product_id = product_id

    async def current(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> UserAuthorization | None:
        """Reject revoked, stale or cross-scope authorization records."""
        if (account_id, workspace_id, product_id) != (
            self._op.access.account_id,
            self._op.access.workspace_id,
            self._product_id,
        ):
            return None
        row = (
            await self._op.db.execute(
                select(
                    GitHubAuthorization.account_id,
                    GitHubAuthorization.workspace_id,
                    GitHubAuthorization.product_id,
                    GitHubConnection.app_id,
                    GitHubConnection.installation_id,
                    GitHubAuthorization.connection_revision,
                    GitHubAuthorization.github_user_id,
                    GitHubAuthorization.credential_ref,
                    GitHubAuthorization.revision,
                )
                .join(
                    GitHubConnection,
                    (GitHubConnection.workspace_id == GitHubAuthorization.workspace_id)
                    & (GitHubConnection.product_id == GitHubAuthorization.product_id),
                )
                .where(
                    GitHubAuthorization.workspace_id == workspace_id,
                    GitHubAuthorization.product_id == product_id,
                    GitHubAuthorization.account_id == account_id,
                    GitHubAuthorization.active.is_(True),
                    GitHubConnection.active.is_(True),
                    member_exists(workspace_id, account_id),
                    active_product(workspace_id, product_id),
                    GitHubAuthorization.connection_revision == GitHubConnection.revision,
                )
            )
        ).one_or_none()
        if row is None:
            return None
        return UserAuthorization(*row)
