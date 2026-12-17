"""Product creation and read contracts."""

from typing import Annotated
from uuid import UUID

from app.modules.products.contracts import CardBackground, ProductIcon, ProductRole
from app.modules.products.policy import PolicyVersion
from pydantic import BaseModel, StringConstraints, model_validator

type Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class ProductName(BaseModel):
    """A trimmed, nonblank product name."""

    name: Name


class ProductSummary(ProductName):
    """A product within the workspace identified by the request path."""

    id: UUID
    icon: ProductIcon = "box"


class ProductCreate(ProductName):
    """Existing clients can omit the card design."""

    background: CardBackground = "mountains"


class Assignment(BaseModel):
    """An explicit grant, including one disabled by a workspace role change."""

    member_id: UUID
    role: ProductRole


class PolicyUpdate(PolicyVersion):
    """Replace the reviewed revision. An explicit list confirms an immediate rollout."""

    reason: (
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
        | None
    ) = None
    affected: list[UUID] | None = None

    @model_validator(mode="after")
    def reason_for_rollout(self) -> PolicyUpdate:
        """Require an explanation when changing rules on started work."""
        if self.affected is not None and self.reason is None:
            raise ValueError("Provide a reason for changing unfinished work.")
        return self
