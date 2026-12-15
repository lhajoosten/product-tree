"""Add product sprints with at most one plan per PBI."""

import sqlalchemy as sa
from alembic import op

revision = "0008_sprint_planning"
down_revision = "0007_pbi_specifications"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Membership references existing PBIs independently of their release."""
    op.create_table(
        "sprints",
        sa.Column("product_id", sa.Uuid(), sa.ForeignKey("products.id"), primary_key=True),
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(120), nullable=False),
    )
    op.create_index(
        "uq_sprints_product_name",
        "sprints",
        ["product_id", sa.text("lower(btrim(name))")],
        unique=True,
    )
    op.create_table(
        "sprint_memberships",
        sa.Column("product_id", sa.Uuid(), primary_key=True),
        sa.Column("pbi_id", sa.Uuid(), primary_key=True),
        sa.Column("sprint_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(["product_id", "pbi_id"], ["pbis.product_id", "pbis.id"]),
        sa.ForeignKeyConstraint(["product_id", "sprint_id"], ["sprints.product_id", "sprints.id"]),
    )


def downgrade() -> None:
    """Remove plans without removing backlog work."""
    op.drop_table("sprint_memberships")
    op.drop_table("sprints")
