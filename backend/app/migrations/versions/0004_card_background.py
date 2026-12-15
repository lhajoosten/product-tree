"""Preserve the mountain illustration on existing products."""

import sqlalchemy as sa
from alembic import op

revision = "0004_card_background"
down_revision = "0003_product_tree"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Store the shared card preset separately from the icon."""
    op.add_column(
        "products",
        sa.Column("background", sa.String(24), nullable=False, server_default="mountains"),
    )


def downgrade() -> None:
    """Remove only the background preference."""
    op.drop_column("products", "background")
