"""Immutable values shared across the account and workspace boundary."""

from dataclasses import dataclass
from typing import Literal, Protocol
from uuid import UUID

from app.modules.authz.public import Role
from sqlalchemy.ext.asyncio import AsyncSession

type Delivery = Literal["pending", "sent", "failed"]
type GrantKind = Literal["bootstrap", "invite", "recovery"]
type RegistrationPurpose = Literal["enrollment", "recovery"]
type CeremonyKind = Literal["register", "sign_in", "reauthenticate", "add_passkey"]


@dataclass(frozen=True)
class Invitation:
    """Workspace scope of an invitation checked under lock."""

    workspace_id: UUID
    role: Role


@dataclass(frozen=True)
class WorkspaceView:
    """Workspace information visible to an authenticated account."""

    id: UUID
    name: str
    role: Role


class WorkspaceOperations(Protocol):
    """The caller owns the transaction for every operation."""

    async def destination(self, db: AsyncSession, workspace_id: UUID | None) -> str:
        """Name of the workspace authorized by a checked grant."""
        ...

    async def visible(self, db: AsyncSession, account_id: UUID) -> list[WorkspaceView]:
        """Return the current memberships for the session summary."""
        ...

    async def check_inviter(self, db: AsyncSession, workspace_id: UUID, issuer_id: UUID) -> None:
        """Lock the workspace and check the issuer before the grant lock."""
        ...

    async def create_first(self, db: AsyncSession, account_id: UUID, name: str) -> None:
        """Create a named workspace for the first owner."""
        ...

    async def enroll(
        self, db: AsyncSession, account_id: UUID, invitation: Invitation | None
    ) -> None:
        """Create the first workspace or apply a verified invitation."""
        ...
