"""Workspace permissions implement the access decision independently of HTTP."""

from typing import get_args

import pytest
from app.modules.identity.public import PermissionDenied, Role
from app.modules.workspaces.access import require_permission
from app.modules.workspaces.contracts import WorkspacePermission


@pytest.mark.parametrize(
    ("role", "allowed"),
    [
        ("owner", {"read_content", "edit_content", "list_members", "manage_members"}),
        ("editor", {"read_content", "edit_content"}),
        ("viewer", {"read_content"}),
    ],
)
def test_permissions(role: Role, allowed: set[WorkspacePermission]) -> None:
    """Any new capability requires an explicit grant."""
    granted = set()
    permissions: tuple[WorkspacePermission, ...] = get_args(WorkspacePermission.__value__)
    for permission in permissions:
        try:
            require_permission(role, permission)
        except PermissionDenied:
            continue
        granted.add(permission)
    assert granted == allowed
