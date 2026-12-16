"""Append execution decisions in PBI order."""

import sqlalchemy as sa
from alembic import op

revision = "0011_execution"
down_revision = "0010_product_policies"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing work starts as a draft with no events."""
    op.create_table(
        "execution_events",
        sa.Column("product_id", sa.Uuid(), primary_key=True),
        sa.Column("pbi_id", sa.Uuid(), primary_key=True),
        sa.Column("version", sa.Integer(), primary_key=True, autoincrement=False),
        sa.Column("task_id", sa.Uuid()),
        sa.Column("actor_id", sa.Uuid(), sa.ForeignKey("accounts.id"), nullable=False),
        sa.Column(
            "occurred_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.clock_timestamp(),
            nullable=False,
        ),
        sa.Column("spec_revision", sa.Integer(), nullable=False),
        sa.Column("policy_revision", sa.Integer()),
        sa.Column("action", sa.String(), nullable=False),
        sa.Column("previous", sa.String(), nullable=False),
        sa.Column("result", sa.String(), nullable=False),
        sa.Column("parent_before", sa.String(), nullable=False),
        sa.Column("parent_after", sa.String(), nullable=False),
        sa.Column("reason", sa.String()),
        sa.ForeignKeyConstraint(["product_id", "pbi_id"], ["pbis.product_id", "pbis.id"]),
    )


def downgrade() -> None:
    """Remove execution history."""
    op.drop_table("execution_events")
