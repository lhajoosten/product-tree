"""Verified workspace scope shared with protected business operations."""

from dataclasses import dataclass
from uuid import UUID

from app.modules.authz.public import Role
from app.modules.workspaces.entities import Membership
from app.modules.workspaces.exceptions import LastOwnerRequired as LastOwnerRequired
from app.modules.workspaces.exceptions import WorkspaceResourceNotFound as WorkspaceResourceNotFound
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


class WorkspaceAccess(BaseModel):
    """Verified scope at the start of one operation. Never cache across requests."""

    model_config = ConfigDict(frozen=True, strict=True, extra="forbid")

    account_id: UUID
    workspace_id: UUID
    workspace_name: str
    role: Role


@dataclass(frozen=True)
class WorkspaceOperation:
    """The database session and verified scope of a single protected request."""

    db: AsyncSession
    access: WorkspaceAccess


async def member_role(op: WorkspaceOperation, member_id: UUID) -> Role | None:
    """Check a target membership under the workspace administration lock."""
    return await op.db.scalar(
        select(Membership.role).where(
            Membership.workspace_id == op.access.workspace_id, Membership.account_id == member_id
        )
    )
