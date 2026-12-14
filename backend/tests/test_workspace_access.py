"""Workspace permissions implement the access decision independently of HTTP."""

import pytest
from app.identity.access import WorkspacePermission, require_permission
from app.identity.errors import PermissionDenied
from app.identity.models import Role


@pytest.mark.parametrize(
    ("role", "allowed"),
    [
        (Role.OWNER, {"READ_CONTENT", "EDIT_CONTENT", "LIST_MEMBERS", "MANAGE_MEMBERS"}),
        (Role.EDITOR, {"READ_CONTENT", "EDIT_CONTENT"}),
        (Role.VIEWER, {"READ_CONTENT"}),
    ],
)
def test_permissions(role: Role, allowed: set[str]) -> None:
    """Any new capability requires an explicit grant."""
    granted = set()
    for permission in WorkspacePermission:
        try:
            require_permission(role, permission)
        except PermissionDenied:
            continue
        granted.add(permission.name)
    assert granted == allowed
