"""Private account profile requests."""

from uuid import UUID

from app.modules.identity.schemas import CeremonyFinish, Name
from pydantic import BaseModel, EmailStr, Field


class ProfileUpdate(BaseModel, extra="forbid"):
    """The expected account guards an open form against a session switch."""

    expected_account_id: UUID
    name: Name


class EmailRequest(BaseModel, extra="forbid"):
    """Request a proof for a validated mailbox on the current profile."""

    expected_account_id: UUID
    email: EmailStr = Field(max_length=254)


class EmailConfirmation(BaseModel, extra="forbid"):
    """Only a signed-in user can redeem a private profile code."""

    expected_account_id: UUID
    code: str = Field(pattern=r"^[0-9]{8}$", repr=False)


class PasskeyOwner(BaseModel, extra="forbid"):
    """Reject stale account forms after switching sessions."""

    expected_account_id: UUID


class PasskeyLabel(PasskeyOwner):
    """Private, user-chosen passkey name."""

    label: Name


class PasskeyRegistration(PasskeyLabel, CeremonyFinish, extra="forbid"):
    """Attestation for the signed-in account and this particular challenge."""


class SessionOwner(BaseModel, extra="forbid"):
    """Keep a confirmation bound to the browser session that opened it."""

    expected_account_id: UUID
    expected_session_id: UUID


class PasswordSetup(PasskeyOwner):
    """Require the current version for replacement."""

    version: UUID | None


class SetupReference(PasskeyOwner):
    """Bind the submitted proof or cancellation to one setup."""

    setup_id: UUID


class PasswordConfirmation(SetupReference):
    """A password cannot be stored before the authenticator is proven."""

    password: str = Field(min_length=1, max_length=256, repr=False)
    code: str = Field(pattern=r"^[0-9]{6}$", repr=False)


class PasswordRemoval(PasskeyOwner):
    """Require the specific pair the user reviewed."""

    version: UUID


class CodeReplacement(PasskeyOwner):
    """Confirm replacement of the set displayed in Security."""

    generation: UUID | None
