"""Identity failures contain no credentials, account identifiers or grant data."""

from app.platform.exceptions import ApplicationException, Definition, FailureContext


class AccessRejected(ApplicationException[FailureContext]):
    """Common boundary for rejected identity operations, including operator commands."""

    def __init__(self) -> None:
        """Keep occurrence data empty even when chaining a verification failure."""
        super().__init__(FailureContext())


class AuthenticationFailed(AccessRejected):
    """The identity proof or grant is invalid."""

    definition = Definition(code="authentication_failed", category="invalid", retryable=False)


class AuthenticationRequired(AccessRejected):
    """Sign in to continue."""

    definition = Definition(
        code="authentication_required", category="unauthenticated", retryable=False
    )


class FreshAuthenticationRequired(AccessRejected):
    """Verify your passkey again to continue."""

    definition = Definition(
        code="fresh_authentication_required", category="forbidden", retryable=False
    )


class PermissionDenied(AccessRejected):
    """You do not have permission to perform this operation."""

    definition = Definition(code="permission_denied", category="forbidden", retryable=False)


class RequestOriginRejected(AccessRejected):
    """The request origin is not allowed."""

    definition = Definition(code="request_origin_rejected", category="forbidden", retryable=False)


class WorkspaceResourceNotFound(AccessRejected):
    """The requested resource was not found."""

    definition = Definition(
        code="workspace_resource_not_found", category="not_found", retryable=False
    )


class IdentityConflict(AccessRejected):
    """The operation conflicts with the current account or membership state."""

    definition = Definition(code="identity_conflict", category="conflict", retryable=False)


class LastOwnerRequired(AccessRejected):
    """The workspace must retain an owner."""

    definition = Definition(code="last_owner_required", category="conflict", retryable=False)


class AuthenticationRateLimited(AccessRejected):
    """Too many authentication attempts."""

    definition = Definition(
        code="authentication_rate_limited", category="rate_limited", retryable=False
    )


class AuthenticationUnavailable(AccessRejected):
    """Browser authentication is unavailable."""

    definition = Definition(
        code="authentication_unavailable", category="dependency", retryable=False
    )
