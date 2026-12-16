"""Preserve policy revisions, rollout scope and effective work rules."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0010_product_policies"
down_revision = "0009_product_roles"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Version zero needs no backfill for existing products or drafts."""
    op.add_column("pbis", sa.Column("estimate_minutes", sa.Integer()))
    op.create_check_constraint("ck_pbi_estimate", "pbis", "estimate_minutes > 0")
    op.create_table(
        "product_policy_changes",
        sa.Column("product_id", sa.Uuid(), sa.ForeignKey("products.id"), primary_key=True),
        sa.Column("revision", sa.Integer(), primary_key=True),
        sa.Column("rules", JSONB(), nullable=False),
        sa.Column("actor_id", sa.Uuid(), sa.ForeignKey("accounts.id"), nullable=False),
        sa.Column(
            "changed_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.clock_timestamp(),
            nullable=False,
        ),
        sa.Column("reason", sa.String(), nullable=True),
        sa.Column("apply_unfinished", sa.Boolean(), nullable=False),
        sa.Column("affected", sa.ARRAY(sa.Uuid()), nullable=False),
    )
    op.create_table(
        "pbi_policies",
        sa.Column("product_id", sa.Uuid(), primary_key=True),
        sa.Column("pbi_id", sa.Uuid(), primary_key=True),
        sa.Column("start_revision", sa.Integer(), nullable=False),
        sa.Column("rules", JSONB(), nullable=False),
        sa.Column("finished", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(["product_id", "pbi_id"], ["pbis.product_id", "pbis.id"]),
    )


def downgrade() -> None:
    """Remove policy snapshots and revision history."""
    op.drop_constraint("ck_pbi_estimate", "pbis")
    op.drop_column("pbis", "estimate_minutes")
    op.drop_table("pbi_policies")
    op.drop_table("product_policy_changes")
