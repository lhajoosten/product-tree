"""Workspace queries and writes in an existing transaction."""

from uuid import UUID

from app.modules.identity.public import Role, account_directory
from app.modules.workspaces.entities import Membership, Workspace
from app.modules.workspaces.public import WorkspaceOperation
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


async def membership(db: AsyncSession, workspace_id: UUID, member_id: UUID) -> Membership | None:
    """Load a single membership in this workspace."""
    return await db.get(Membership, (workspace_id, member_id))


async def has_other_owner(db: AsyncSession, workspace_id: UUID, member_id: UUID) -> bool:
    """Check for a remaining owner under the workspace lock."""
    query = (
        select(Membership.account_id)
        .where(
            Membership.workspace_id == workspace_id,
            Membership.role == Role.OWNER,
            Membership.account_id != member_id,
        )
        .limit(1)
    )
    return await db.scalar(query) is not None


async def rename(op: WorkspaceOperation, name: str) -> None:
    """Rename only the locked workspace."""
    await op.db.execute(
        update(Workspace).where(Workspace.id == op.access.workspace_id).values(name=name)
    )


async def members(op: WorkspaceOperation) -> list[tuple[UUID, str, Role]]:
    """Read the scoped member directory in stable name order."""
    accounts = account_directory()
    rows = await op.db.execute(
        select(accounts.c.id, accounts.c.name, Membership.role)
        .join(Membership, Membership.account_id == accounts.c.id)
        .where(Membership.workspace_id == op.access.workspace_id)
        .order_by(accounts.c.name, accounts.c.id)
    )
    return [(identifier, name, role) for identifier, name, role in rows]
