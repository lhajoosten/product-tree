"""Retain each branch as one recoverable operation independent of execution."""

import sqlalchemy as sa
from alembic import op

revision = "0025_retirement"
down_revision = "0024_sibling_order"
branch_labels = None
depends_on = None

_TABLES = ("epics", "features", "pbis", "pbi_tasks", "releases", "sprints")


def upgrade() -> None:
    """Existing records have no retirement and stay active."""
    op.create_table(
        "retirements",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "product_id", sa.Uuid(), sa.ForeignKey("products.id"), nullable=False, index=True
        ),
        sa.Column("actor_id", sa.Uuid(), nullable=False),
        sa.Column("state", sa.String(10), nullable=False),
        sa.Column("snapshot", sa.Text(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("restored_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("state IN ('archived', 'trashed')", name="ck_retirement_state"),
    )
    for table in _TABLES:
        op.add_column(
            table,
            sa.Column("retirement_id", sa.Uuid(), sa.ForeignKey("retirements.id"), nullable=True),
        )


def downgrade() -> None:
    """Avoid making retired records active by accident."""
    if op.get_bind().scalar(sa.text("select exists(select 1 from retirements)")):
        raise RuntimeError("Retirement history exists. Preserve it before downgrading.")
    for table in _TABLES:
        op.drop_column(table, "retirement_id")
    op.drop_table("retirements")
