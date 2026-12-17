"""One short-lived inverse per actor and product."""

import sqlalchemy as sa
from alembic import op

revision = "0027_product_undo"
down_revision = "0026_product_retirement"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing work has no pending undo."""
    op.create_table(
        "product_undos",
        sa.Column("product_id", sa.Uuid(), sa.ForeignKey("products.id"), primary_key=True),
        sa.Column("actor_id", sa.Uuid(), primary_key=True),
        sa.Column("token", sa.Uuid(), nullable=False),
        sa.Column("inverse", sa.Text(), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    """Drop transient commands without touching history or retirements."""
    op.drop_table("product_undos")
