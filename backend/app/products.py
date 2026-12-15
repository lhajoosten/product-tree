"""Products inherit their owning workspace's access boundary."""

from uuid import UUID, uuid4

from app.platform.database import Base
from app.platform.exceptions import ApplicationException, Definition, FailureContext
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


class ProductNameTaken(ApplicationException[FailureContext]):
    """The selected workspace already has a product with this name."""

    definition = Definition(code="product_name_taken", category="conflict", retryable=False)


class AssignmentChanged(ApplicationException[FailureContext]):
    """Another edit changed the release reviewed by the planner."""

    definition = Definition(code="assignment_changed", category="conflict", retryable=False)


class BacklogChanged(ApplicationException[FailureContext]):
    """The reviewed positions or release assignments changed."""

    definition = Definition(code="backlog_changed", category="conflict", retryable=False)


class SpecificationChanged(ApplicationException[FailureContext]):
    """The revision or referenced children no longer match the reviewed draft."""

    definition = Definition(code="specification_changed", category="conflict", retryable=False)


class SprintNameTaken(ApplicationException[FailureContext]):
    """Sprint names distinguish plans within a product."""

    definition = Definition(code="sprint_name_taken", category="conflict", retryable=False)


class SprintConflict(ApplicationException[FailureContext]):
    """A PBI cannot be moved out of a different sprint implicitly."""

    definition = Definition(code="sprint_conflict", category="conflict", retryable=False)
