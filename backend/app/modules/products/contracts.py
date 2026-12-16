"""Product values shared by persistence and the explorer."""

from dataclasses import dataclass
from enum import StrEnum
from typing import Literal
from uuid import UUID

type CardBackground = Literal["mountains", "coast", "dunes", "blank"]
type ProductIcon = Literal["box", "chef", "leaf", "star", "code", "book"]


@dataclass(frozen=True)
class ProductView:
    """Snapshot of the locked explorer root, without a tracked database entity."""

    id: UUID
    name: str
    icon: str
    background: str


class ProductRole(StrEnum):
    """Predefined responsibilities scoped to a single product."""

    DEVELOPER = "developer"
    TECHNICAL_REVIEWER = "technical_reviewer"
    VERIFIER = "verifier"
    PRODUCT_APPROVER = "product_approver"
    BASELINE_APPROVER = "baseline_approver"
