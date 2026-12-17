"""Workspace requests and membership summaries."""

from app.modules.authn.schemas import AccountSummary, Name
from app.modules.authz.public import Role
from pydantic import BaseModel


class WorkspaceName(BaseModel):
    """Validated workspace display text."""

    name: Name


class WorkspaceRole(BaseModel):
    """Requested role for a new or existing member."""

    role: Role


class MemberSummary(AccountSummary, WorkspaceRole):
    """A visible member and their current role."""
