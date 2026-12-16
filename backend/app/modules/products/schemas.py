"""Product creation and read contracts."""

from typing import Annotated
from uuid import UUID

from app.modules.products.contracts import CardBackground, ProductRole
from pydantic import BaseModel, StringConstraints

type Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class ProductName(BaseModel):
    """A trimmed, nonblank product name."""

    name: Name


class ProductSummary(ProductName):
    """A product within the workspace identified by the request path."""

    id: UUID


class ProductCreate(ProductName):
    """Existing clients can omit the card design."""

    background: CardBackground = "mountains"


class Assignment(BaseModel):
    """An explicit grant, including one disabled by a workspace role change."""

    member_id: UUID
    role: ProductRole
