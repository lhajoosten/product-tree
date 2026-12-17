"""Public failures for workspaces."""

from typing import final

from app.platform.exceptions import (
    AccessRejected,
    ConflictException,
    NotFoundException,
)


@final
class WorkspaceResourceNotFound(NotFoundException, AccessRejected):
    """The requested resource was not found."""

    code = "workspace_resource_not_found"
    message = "The requested resource was not found."


@final
class LastOwnerRequired(ConflictException, AccessRejected):
    """The workspace must retain an owner."""

    code = "last_owner_required"
    message = "The workspace must retain an owner."
