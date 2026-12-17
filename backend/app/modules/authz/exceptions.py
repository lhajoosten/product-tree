"""Public failures for authz."""

from typing import final

from app.platform.exceptions import (
    AccessRejected,
    ForbiddenException,
)


@final
class PermissionDenied(ForbiddenException, AccessRejected):
    """You do not have permission to perform this operation."""

    code = "permission_denied"
    message = "You do not have permission to perform this operation."
