"""Workspace contributions to the current HTTP event."""

from collections.abc import Generator
from contextlib import contextmanager
from typing import Literal
from uuid import UUID

from app.modules.identity.public import AccessRejected, Role
from app.modules.workspaces.contracts import WorkspacePermission
from app.platform.observability.recorder import current_recorder
from app.platform.observability.schema import EventContext


class WorkspaceContext(EventContext):
    """The workspace and role verified for the acting user."""

    id: str
    role: Role


class AuthorizationContext(EventContext):
    """Access decision independent of the final business outcome."""

    permission: WorkspacePermission
    outcome: Literal["granted", "denied"]


class MembershipContext(EventContext):
    """The verified member affected by an administrative operation."""

    member_id: str


def record_workspace(workspace_id: UUID, role: Role) -> None:
    """Contribute only after verifying membership or committing a new membership."""
    if recorder := current_recorder():
        recorder.add_context(WorkspaceContext(id=str(workspace_id), role=role))


@contextmanager
def observe_authorization(permission: WorkspacePermission) -> Generator[None]:
    """Record the access check separately from failures in subsequent work."""
    recorder = current_recorder()
    if not recorder:
        yield
        return
    try:
        yield
    except AccessRejected:
        recorder.add_context(AuthorizationContext(permission=permission, outcome="denied"))
        raise
    else:
        recorder.add_context(AuthorizationContext(permission=permission, outcome="granted"))
