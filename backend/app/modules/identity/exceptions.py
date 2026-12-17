"""Identity failures contain no credentials, account identifiers or grant data."""

from typing import final

from app.platform.exceptions import (
    ConflictException,
    DependencyException,
    ForbiddenException,
    InvalidException,
    NotFoundException,
    PublicException,
    RateLimitedException,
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
class FreshAuthenticationRequired(ForbiddenException, AccessRejected):
    """Verify your passkey again to continue."""

    code = "fresh_authentication_required"
    message = "Verify your passkey again to continue."


@final
class PermissionDenied(ForbiddenException, AccessRejected):
    """You do not have permission to perform this operation."""

    code = "permission_denied"
    message = "You do not have permission to perform this operation."


@final
class RequestOriginRejected(ForbiddenException, AccessRejected):
    """The request origin is not allowed."""

    code = "request_origin_rejected"
    message = "The request origin is not allowed."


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
class AuthenticationRateLimited(RateLimitedException, AccessRejected):
    """Too many authentication attempts."""

    code = "authentication_rate_limited"
    message = "Too many authentication attempts."


@final
class AuthenticationUnavailable(DependencyException, AccessRejected):
    """Browser authentication is unavailable."""

    code = "authentication_unavailable"
    message = "Browser authentication is unavailable."


@final
class EmailUnavailable(ConflictException, AccessRejected):
    """The proven address cannot be assigned to this account."""

    code = "email_unavailable"
    message = "Choose a different email address."


@final
class EmailDeliveryFailed(DependencyException, AccessRejected):
    """The mail transport is missing or could not accept this message."""

    code = "email_delivery_failed"
    message = "Could not send email. Try again later."


@final
class LastPasskeyRequired(ConflictException, AccessRejected):
    """The account needs at least one usable sign-in method."""

    code = "last_passkey_required"
    message = "Add another passkey before revoking this one."


@final
class PasswordRejected(InvalidException, AccessRejected):
    """Reject weak passwords without echoing any submitted content."""

    code = "password_rejected"
    message = "Choose a longer password that is not commonly used or compromised."
