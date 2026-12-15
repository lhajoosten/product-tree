"""Workspace requests and membership summaries."""

from app.modules.identity.public import Role
from app.modules.identity.schemas import AccountSummary, Name
from pydantic import BaseModel


class WorkspaceName(BaseModel):
    """Validated workspace display text."""

    name: Name


class WorkspaceRole(BaseModel):
    """Requested role for a new or existing member."""

    role: Role


class MemberSummary(AccountSummary, WorkspaceRole):
    """A visible member and their current role."""
