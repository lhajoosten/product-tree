"""Identity failures contain no credentials, account identifiers or grant data."""

from typing import final

from app.platform.exceptions import (
    AccessRejected,
    ConflictException,
)


@final
class IdentityConflict(ConflictException, AccessRejected):
    """The operation conflicts with the current account or membership state."""

    code = "identity_conflict"
    message = "The operation conflicts with the current account or membership state."


@final
class EmailUnavailable(ConflictException, AccessRejected):
    """The proven address cannot be assigned to this account."""

    code = "email_unavailable"
    message = "Choose a different email address."
