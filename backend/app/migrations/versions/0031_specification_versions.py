"""Retain snapshots without inventing prior authors or versions."""

import sqlalchemy as sa
from alembic import op

revision = "0031_specification_versions"
down_revision = "0030_task_blockers"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """The first edit of a legacy specification retains the current baseline."""
    op.create_table(
        "specification_versions",
        sa.Column("spec_id", sa.Uuid(), sa.ForeignKey("pbi_specifications.id"), primary_key=True),
        sa.Column("revision", sa.Integer(), primary_key=True),
        sa.Column("actor_id", sa.Uuid(), sa.ForeignKey("accounts.id")),
        sa.Column("saved_at", sa.DateTime(timezone=True)),
        sa.Column("snapshot", sa.Text(), nullable=False),
        sa.CheckConstraint(
            "(actor_id IS NULL) = (saved_at IS NULL)", name="ck_version_attribution"
        ),
    )


def downgrade() -> None:
    """Remove saved copies, leaving current specifications intact."""
    op.drop_table("specification_versions")
