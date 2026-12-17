"""Private account profile requests."""

from uuid import UUID

from app.modules.identity.schemas import Name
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
