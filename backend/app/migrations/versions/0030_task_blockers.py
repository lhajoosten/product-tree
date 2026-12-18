"""Informational task blockers follow tasks between PBIs."""

import sqlalchemy as sa
from alembic import op

revision = "0030_task_blockers"
down_revision = "0029_branch_notes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Keep the original report and one immutable resolution."""
    op.create_table(
        "task_blockers",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("spec_id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("actor_id", sa.Uuid(), sa.ForeignKey("accounts.id"), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.clock_timestamp(),
            nullable=False,
        ),
        sa.Column("resolution", sa.Text()),
        sa.Column("resolved_by", sa.Uuid(), sa.ForeignKey("accounts.id")),
        sa.Column("resolved_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(
            ["spec_id", "task_id"], ["pbi_tasks.spec_id", "pbi_tasks.id"], onupdate="CASCADE"
        ),
        sa.CheckConstraint(
            "(resolved_at IS NULL) = (resolved_by IS NULL) AND (resolved_at IS NULL) = (resolution IS NULL)",
            name="ck_blocker_resolution",
        ),
    )
    op.create_index("ix_blocker_task", "task_blockers", ["spec_id", "task_id"])


def downgrade() -> None:
    """Remove blocker records without changing tasks or execution."""
    op.drop_table("task_blockers")
