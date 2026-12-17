"""A verified principal is valid within one transaction."""

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID


@dataclass(frozen=True)
class Principal:
    """Verified account details for one transaction."""

    id: UUID
    name: str
    verified_at: datetime
