"""HTTP projections of browser identity and workspace failures."""

from typing import Literal

from app.modules.identity import exceptions as errors
from app.modules.identity.dependencies import SAFE_METHODS
from app.platform.database import DatabaseError, DataIntegrityError
from app.platform.exceptions import ApplicationException
from app.platform.http.errors import Binding, Problem, database_bindings, route_responses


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


identity_bindings = (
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
        excluded_methods=SAFE_METHODS,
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


def identity_responses(
    *exceptions: type[ApplicationException],
    additional: tuple[Binding, ...] = (),
    validation: bool = False,
) -> dict[int | str, dict[str, object]]:
    """Every private route requires browser configuration and a transaction."""
    return route_responses(
        errors.AuthenticationUnavailable,
        DatabaseError,
        DataIntegrityError,
        *exceptions,
        bindings=(*database_bindings, *identity_bindings, *additional),
        validation=validation,
    )
