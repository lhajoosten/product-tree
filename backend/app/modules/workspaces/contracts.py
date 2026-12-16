"""Workspace permissions shared by access checks and authorization events."""

from typing import Literal

type WorkspacePermission = Literal["read_content", "edit_content", "list_members", "manage_members"]
