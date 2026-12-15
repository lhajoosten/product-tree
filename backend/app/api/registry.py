"""Compose feature-owned failures with the shared API contract."""

from typing import Literal

from app.identity import errors
from app.platform.http.errors import Binding, ExceptionRegistry, Problem, database_bindings
from app.products import AssignmentChanged, BacklogChanged, ProductNameTaken


class AuthenticationFailedProblem(Problem):
    """The identity proof or grant is invalid."""

    code: Literal["authentication_failed"]


class AuthenticationRequiredProblem(Problem):
    """Sign in to continue."""

    code: Literal["authentication_required"]


class FreshAuthenticationRequiredProblem(Problem):
    """Verify your passkey again to continue."""

    code: Literal["fresh_authentication_required"]


class PermissionDeniedProblem(Problem):
    """You do not have permission to perform this operation."""

    code: Literal["permission_denied"]


class RequestOriginRejectedProblem(Problem):
    """The request origin is not allowed."""

    code: Literal["request_origin_rejected"]


class WorkspaceResourceNotFoundProblem(Problem):
    """The requested resource was not found."""

    code: Literal["workspace_resource_not_found"]


class IdentityConflictProblem(Problem):
    """The operation conflicts with the current account or membership state."""

    code: Literal["identity_conflict"]


class LastOwnerRequiredProblem(Problem):
    """The workspace must retain an owner."""

    code: Literal["last_owner_required"]


class AuthenticationRateLimitedProblem(Problem):
    """Too many authentication attempts."""

    code: Literal["authentication_rate_limited"]


class AuthenticationUnavailableProblem(Problem):
    """Browser authentication is unavailable."""

    code: Literal["authentication_unavailable"]


class BacklogChangedProblem(Problem):
    """Review the saved order before trying again."""

    code: Literal["backlog_changed"]


class AssignmentChangedProblem(Problem):
    """The reviewed release is no longer current."""

    code: Literal["assignment_changed"]


class ProductNameTakenProblem(Problem):
    """The name is already in use in this workspace."""

    code: Literal["product_name_taken"]


registry = ExceptionRegistry(
    *database_bindings,
    Binding(BacklogChanged, BacklogChangedProblem, "Review the updated backlog before reordering."),
    Binding(
        AssignmentChanged,
        AssignmentChangedProblem,
        "Review the current release assignment before rescheduling.",
    ),
    Binding(
        ProductNameTaken,
        ProductNameTakenProblem,
        "This workspace already has a product with that name.",
    ),
    Binding(
        errors.AuthenticationFailed,
        AuthenticationFailedProblem,
        "The identity proof or grant is invalid.",
    ),
    Binding(errors.AuthenticationRequired, AuthenticationRequiredProblem, "Sign in to continue."),
    Binding(
        errors.FreshAuthenticationRequired,
        FreshAuthenticationRequiredProblem,
        "Verify your passkey again to continue.",
    ),
    Binding(
        errors.PermissionDenied,
        PermissionDeniedProblem,
        "You do not have permission to perform this operation.",
    ),
    Binding(
        errors.RequestOriginRejected,
        RequestOriginRejectedProblem,
        "The request origin is not allowed.",
    ),
    Binding(
        errors.WorkspaceResourceNotFound,
        WorkspaceResourceNotFoundProblem,
        "The requested resource was not found.",
    ),
    Binding(
        errors.IdentityConflict,
        IdentityConflictProblem,
        "The operation conflicts with the current account or membership state.",
    ),
    Binding(
        errors.LastOwnerRequired, LastOwnerRequiredProblem, "The workspace must retain an owner."
    ),
    Binding(
        errors.AuthenticationRateLimited,
        AuthenticationRateLimitedProblem,
        "Too many authentication attempts.",
    ),
    Binding(
        errors.AuthenticationUnavailable,
        AuthenticationUnavailableProblem,
        "Browser authentication is unavailable.",
    ),
)
