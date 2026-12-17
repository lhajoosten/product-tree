"""Workspace permissions implement the access decision independently of HTTP."""

from typing import get_args

import pytest
from app.modules.authz.public import (
    ROLES,
    Role,
    WorkspacePermission,
    allows,
    permission_can_be_denied,
)
from app.modules.identity.public import PermissionDenied
from app.modules.workspaces.access import require_permission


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


def test_conditional_denials() -> None:
    """The documented denial surface follows the same permission matrix."""
    permissions: tuple[WorkspacePermission, ...] = get_args(WorkspacePermission.__value__)
    for permission in permissions:
        assert permission_can_be_denied(permission) == any(
            not allows(role, permission) for role in ROLES
        )
