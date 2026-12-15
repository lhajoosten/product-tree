"""Products inherit their owning workspace's access boundary."""

from uuid import UUID, uuid4

from app.platform.database import Base
from sqlalchemy import ForeignKey, Index, String, func
from sqlalchemy.orm import Mapped, mapped_column


class Product(Base):
    """The stable root of a product tree."""

    __tablename__ = "products"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    workspace_id: Mapped[UUID] = mapped_column(ForeignKey("workspaces.id"))
    name: Mapped[str] = mapped_column(String(120))
    icon: Mapped[str] = mapped_column(String(24), server_default="box")
    background: Mapped[str] = mapped_column(String(24), server_default="mountains")

    __table_args__ = (
        Index(
            "uq_products_workspace_name", workspace_id, func.lower(func.btrim(name)), unique=True
        ),
    )
