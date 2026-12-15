"""Verified workspace scope shared with protected business operations."""

from dataclasses import dataclass
from uuid import UUID

from app.modules.identity.public import Role
from pydantic import BaseModel, ConfigDict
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
