"""Preserve sprint membership and require an explicit start."""

import sqlalchemy as sa
from alembic import op

revision = "0034_sprint_plans"
down_revision = "0033_refine_ideas"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing selections do not imply a commitment."""
    op.add_column("sprints", sa.Column("goal", sa.Text()))
    op.add_column("sprints", sa.Column("start_date", sa.Date()))
    op.add_column("sprints", sa.Column("end_date", sa.Date()))
    op.add_column("sprints", sa.Column("capacity_minutes", sa.Integer()))
    op.add_column(
        "sprints", sa.Column("state", sa.String(12), nullable=False, server_default="planned")
    )
    op.add_column("sprints", sa.Column("version", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("sprints", sa.Column("started_at", sa.DateTime(timezone=True)))
    op.add_column("sprints", sa.Column("started_by", sa.Uuid()))
    op.create_index(
        "uq_active_sprint",
        "sprints",
        ["product_id"],
        unique=True,
        postgresql_where=sa.text("state='active'"),
    )
    op.create_check_constraint("ck_sprint_capacity", "sprints", "capacity_minutes > 0")
    op.create_check_constraint("ck_sprint_dates", "sprints", "start_date <= end_date")
    op.create_check_constraint("ck_sprint_state", "sprints", "state IN ('planned','active')")


def downgrade() -> None:
    """Keep sprint names and work assignments."""
    op.drop_index("uq_active_sprint", table_name="sprints")
    for field in (
        "goal",
        "start_date",
        "end_date",
        "capacity_minutes",
        "state",
        "version",
        "started_at",
        "started_by",
    ):
        op.drop_column("sprints", field)
