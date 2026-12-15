"""Product creation and read contracts."""

from typing import Literal
from uuid import UUID

from app.schemas.identity import Name
from pydantic import BaseModel

type CardBackground = Literal["mountains", "coast", "dunes", "blank"]


class ProductName(BaseModel):
    """A trimmed, nonblank product name."""

    name: Name


class ProductSummary(ProductName):
    """A product within the workspace identified by the request path."""

    id: UUID


class ProductCreate(ProductName):
    """Existing clients can omit the card design."""

    background: CardBackground = "mountains"
