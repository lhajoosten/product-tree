"""Immutable values shared across the account and workspace boundary."""

from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Protocol
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession


class Role(StrEnum):
    """Permissions attached to a workspace membership."""

    OWNER = "owner"
    EDITOR = "editor"
    VIEWER = "viewer"


class GrantKind(StrEnum):
    """The operation authorized by a one-time grant."""

    BOOTSTRAP = "bootstrap"
    INVITE = "invite"
    RECOVERY = "recovery"


class RegistrationPurpose(StrEnum):
    """The operation the user selected before presenting a grant."""

    ENROLLMENT = "enrollment"
    RECOVERY = "recovery"


class CeremonyKind(StrEnum):
    """Mutually exclusive uses of a WebAuthn challenge."""

    REGISTER = "register"
    SIGN_IN = "sign_in"
    REAUTHENTICATE = "reauthenticate"


@dataclass(frozen=True)
class Principal:
    """Verified account details for one transaction."""

    id: UUID
    name: str
    verified_at: datetime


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

    async def visible(self, db: AsyncSession, account_id: UUID) -> list[WorkspaceView]:
        """Return the current memberships for the session summary."""
        ...

    async def check_inviter(self, db: AsyncSession, workspace_id: UUID, issuer_id: UUID) -> None:
        """Lock the workspace and check the issuer before the grant lock."""
        ...

    async def enroll(
        self, db: AsyncSession, account_id: UUID, invitation: Invitation | None
    ) -> None:
        """Create the first workspace or apply a verified invitation."""
        ...
