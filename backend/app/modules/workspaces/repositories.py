"""Workspace queries and writes in an existing transaction."""

from uuid import UUID

from app.modules.authn.public import invite, revoke_invitations
from app.modules.authz.public import Role
from app.modules.identity.public import account_directory
from app.modules.workspaces.entities import Membership, Workspace
from app.modules.workspaces.public import WorkspaceOperation
from app.platform.persistence import Reader, Writer
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession


async def create(db: AsyncSession, name: str) -> UUID:
    """Flush the workspace before inserting its first membership."""
    workspace = Workspace(name=name)
    db.add(workspace)
    await db.flush()
    return workspace.id


def add_member(db: AsyncSession, workspace_id: UUID, account_id: UUID, role: Role) -> None:
    """Stage a new membership under the workspace lock."""
    db.add(Membership(workspace_id=workspace_id, account_id=account_id, role=role))


class MembershipReader(Reader):
    """Membership checks during enrollment or authorized administration."""

    async def membership(self, workspace_id: UUID, member_id: UUID) -> Membership | None:
        """Both key components are required even before enrollment."""
        return await self._optional(
            select(Membership).where(
                Membership.workspace_id == workspace_id, Membership.account_id == member_id
            )
        )


class WorkspaceReader(Reader):
    """Read the authorized workspace summary without another query."""

    def __init__(self, op: WorkspaceOperation) -> None:
        """Reuse the verified workspace transaction."""
        super().__init__(op.db)
        self.access = op.access


class MemberReader(WorkspaceReader):
    """Directory access is reserved for the list-members permission."""

    async def members(self) -> list[tuple[UUID, str, Role]]:
        """Keep multi-column directory mapping explicit."""
        accounts = account_directory()
        rows = await self._session.execute(
            select(accounts.c.id, accounts.c.name, Membership.role)
            .join(Membership, Membership.account_id == accounts.c.id)
            .where(Membership.workspace_id == self.access.workspace_id)
            .order_by(accounts.c.name, accounts.c.id)
        )
        return [(identifier, name, role) for identifier, name, role in rows]


class WorkspaceWriter(WorkspaceReader, Writer):
    """Content edits grant no access to membership administration."""

    async def rename(self, name: str) -> None:
        """Rename only the locked workspace."""
        await self._session.execute(
            update(Workspace).where(Workspace.id == self.access.workspace_id).values(name=name)
        )


class MemberWriter(Writer):
    """Persist changes after the owner and freshness checks."""

    def __init__(self, op: WorkspaceOperation) -> None:
        """Reuse the verified workspace transaction."""
        super().__init__(op.db)
        self._access = op.access

    async def membership(self, member_id: UUID) -> Membership | None:
        """Read a member within the verified scope."""
        return await MembershipReader(self._session).membership(
            self._access.workspace_id, member_id
        )

    async def has_other_owner(self, member_id: UUID) -> bool:
        """Check under the same workspace lock as the change."""
        return await self._exists(
            select(Membership.account_id).where(
                Membership.workspace_id == self._access.workspace_id,
                Membership.role == "owner",
                Membership.account_id != member_id,
            )
        )

    async def remove(self, membership: Membership) -> None:
        """Stage removal after the ownership check."""
        await self._delete(membership)

    def issue_invitation(self, role: Role) -> str:
        """Create an invitation on behalf of this owner."""
        return invite(self._session, self._access.workspace_id, self._access.account_id, role)

    async def revoke(self, member_id: UUID) -> None:
        """Revoke outstanding grants from a departing owner."""
        await revoke_invitations(self._session, self._access.workspace_id, member_id)
