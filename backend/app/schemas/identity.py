"""Wire contracts for browser identity and workspace membership."""

from typing import Annotated
from uuid import UUID

from app.identity.models import RegistrationPurpose, Role
from pydantic import BaseModel, Field, StringConstraints

type Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
type Token = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{43}$")]


class GrantToken(BaseModel):
    """A single-use bearer grant."""

    token: Token


class RegistrationStart(GrantToken):
    """A grant, intended operation and display name for new accounts."""

    purpose: RegistrationPurpose | None = None
    name: Name | None = None


class CeremonyFinish(BaseModel):
    """A browser response to a short-lived WebAuthn challenge."""

    ceremony_id: UUID
    credential_json: str = Field(max_length=65_536)


class AccountSummary(BaseModel):
    """The application identity for the active session."""

    id: UUID
    name: str


class WorkspaceSummary(BaseModel):
    """Workspace identity and the caller's current role."""

    id: UUID
    name: str
    role: Role


class SessionSummary(BaseModel):
    """The active application identity and accessible workspaces."""

    account: AccountSummary
    workspaces: list[WorkspaceSummary]
    freshly_verified: bool


class WorkspaceName(BaseModel):
    """Validated workspace display text."""

    name: Name


class WorkspaceRole(BaseModel):
    """Requested role for a new or existing member."""

    role: Role


class MemberSummary(AccountSummary, WorkspaceRole):
    """A visible member and their current role."""
