"""Preserve the current name order as each product's initial backlog."""

import sqlalchemy as sa
from alembic import op

revision = "0006_backlog_priority"
down_revision = "0005_release_changes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Higher numbers come first. Defer uniqueness until both swap writes finish."""
    op.add_column("pbis", sa.Column("priority", sa.Integer(), nullable=True))
    op.execute("""
        WITH ranked AS (
            SELECT product_id, id,
                   row_number() OVER (PARTITION BY product_id ORDER BY lower(name) DESC, id DESC) AS priority
            FROM pbis
        )
        UPDATE pbis SET priority = ranked.priority
        FROM ranked WHERE pbis.product_id = ranked.product_id AND pbis.id = ranked.id
    """)
    op.alter_column("pbis", "priority", nullable=False)
    op.create_unique_constraint(
        "uq_pbis_product_priority",
        "pbis",
        ["product_id", "priority"],
        deferrable=True,
        initially="DEFERRED",
    )


def downgrade() -> None:
    """Remove ordering without dropping work."""
    op.drop_constraint("uq_pbis_product_priority", "pbis", type_="unique")
    op.drop_column("pbis", "priority")
