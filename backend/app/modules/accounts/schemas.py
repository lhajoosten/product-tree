"""Private account profile requests."""

from uuid import UUID

from app.modules.identity.schemas import Name
from pydantic import BaseModel


class ProfileUpdate(BaseModel, extra="forbid"):
    """The expected account guards an open form against a session switch."""

    expected_account_id: UUID
    name: Name
