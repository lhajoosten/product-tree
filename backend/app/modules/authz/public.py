"""Workspace permissions evaluated against a role supplied by the workspace."""

from typing import Literal, get_args

from app.modules.authz.exceptions import PermissionDenied as PermissionDenied

type Role = Literal["owner", "editor", "viewer"]
ROLES: tuple[Role, ...] = get_args(Role.__value__)


type WorkspacePermission = Literal["read_content", "edit_content", "list_members", "manage_members"]
_ALLOWED_ROLES: dict[WorkspacePermission, tuple[Role, ...]] = {
    "read_content": ("owner", "editor", "viewer"),
    "edit_content": ("owner", "editor"),
    "list_members": ("owner",),
    "manage_members": ("owner",),
}


def permission_can_be_denied(permission: WorkspacePermission) -> bool:
    """Whether a current workspace member can lack this permission."""
    return any(role not in _ALLOWED_ROLES[permission] for role in ROLES)


def allows(role: Role, permission: WorkspacePermission) -> bool:
    """Only explicit grants allow an action."""
    return role in _ALLOWED_ROLES.get(permission, ())
