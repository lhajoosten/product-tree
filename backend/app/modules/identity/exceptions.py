"""Identity failures contain no credentials, account identifiers or grant data."""

from typing import final

from app.platform.exceptions import (
    ConflictException,
    ForbiddenException,
    InvalidException,
    NotFoundException,
    PublicException,
    UnauthenticatedException,
)


class AccessRejected(PublicException):
    """Common boundary for rejected identity operations, including operator commands."""


@final
class AuthenticationFailed(InvalidException, AccessRejected):
    """The identity proof or grant is invalid."""

    code = "authentication_failed"
    message = "The identity proof or grant is invalid."


@final
class AuthenticationRequired(UnauthenticatedException, AccessRejected):
    """Sign in to continue."""

    code = "authentication_required"
    message = "Sign in to continue."


@final
class PermissionDenied(ForbiddenException, AccessRejected):
    """You do not have permission to perform this operation."""

    code = "permission_denied"
    message = "You do not have permission to perform this operation."


@final
class WorkspaceResourceNotFound(NotFoundException, AccessRejected):
    """The requested resource was not found."""

    code = "workspace_resource_not_found"
    message = "The requested resource was not found."


@final
class IdentityConflict(ConflictException, AccessRejected):
    """The operation conflicts with the current account or membership state."""

    code = "identity_conflict"
    message = "The operation conflicts with the current account or membership state."


@final
class LastOwnerRequired(ConflictException, AccessRejected):
    """The workspace must retain an owner."""

    code = "last_owner_required"
    message = "The workspace must retain an owner."


@final
class EmailUnavailable(ConflictException, AccessRejected):
    """The proven address cannot be assigned to this account."""

    code = "email_unavailable"
    message = "Choose a different email address."
