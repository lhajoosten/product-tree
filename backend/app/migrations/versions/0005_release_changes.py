"""Record PBI release transitions without rewriting existing assignments."""

import sqlalchemy as sa
from alembic import op

revision = "0005_release_changes"
down_revision = "0004_card_background"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Retain both sides of each change, including unscheduled work."""
    op.create_table(
        "pbi_release_changes",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("product_id", sa.Uuid(), nullable=False),
        sa.Column("pbi_id", sa.Uuid(), nullable=False),
        sa.Column("previous_release_id", sa.Uuid(), nullable=True),
        sa.Column("release_id", sa.Uuid(), nullable=True),
        sa.Column("changed_by", sa.Uuid(), sa.ForeignKey("accounts.id"), nullable=False),
        sa.Column(
            "changed_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.clock_timestamp(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["product_id", "pbi_id"], ["pbis.product_id", "pbis.id"]),
        sa.ForeignKeyConstraint(
            ["product_id", "previous_release_id"], ["releases.product_id", "releases.id"]
        ),
        sa.ForeignKeyConstraint(
            ["product_id", "release_id"], ["releases.product_id", "releases.id"]
        ),
    )


def downgrade() -> None:
    """Drop the transition log and retain the current assignments."""
    op.drop_table("pbi_release_changes")
