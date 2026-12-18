"""Product values shared by persistence and the explorer."""

from dataclasses import dataclass
from typing import Literal, get_args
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
    purpose: str | None = None
    objective: str | None = None


type ProductRole = Literal[
    "developer", "technical_reviewer", "verifier", "product_approver", "baseline_approver"
]
PRODUCT_ROLES: tuple[ProductRole, ...] = get_args(ProductRole.__value__)
