"""Retain the product root and reserve its name during retirement."""

import sqlalchemy as sa
from alembic import op

revision = "0026_product_retirement"
down_revision = "0025_retirement"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing products remain visible."""
    op.add_column("products", sa.Column("retirement_id", sa.Uuid(), nullable=True))


def downgrade() -> None:
    """Remove product visibility metadata."""
    op.drop_column("products", "retirement_id")
