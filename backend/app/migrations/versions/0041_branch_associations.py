"""Persist scoped references to existing GitHub branches."""

import sqlalchemy as sa
from alembic import op

revision = "0041_branch_associations"
down_revision = "0040_github_connections"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Create links without inventing associations for existing work."""
    op.create_table(
        "branch_associations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("product_id", sa.Uuid(), sa.ForeignKey("products.id"), nullable=False),
        sa.Column("pbi_id", sa.Uuid()),
        sa.Column("spec_id", sa.Uuid()),
        sa.Column("task_id", sa.Uuid()),
        sa.Column("repository_id", sa.BigInteger(), nullable=False),
        sa.Column("ref", sa.String(255), nullable=False),
        sa.Column("verified_head", sa.String(40), nullable=False),
        sa.ForeignKeyConstraint(["product_id", "pbi_id"], ["pbis.product_id", "pbis.id"]),
        sa.ForeignKeyConstraint(
            ["spec_id", "task_id"], ["pbi_tasks.spec_id", "pbi_tasks.id"], onupdate="CASCADE"
        ),
        sa.CheckConstraint(
            "(pbi_id IS NOT NULL AND spec_id IS NULL AND task_id IS NULL) OR (pbi_id IS NULL AND spec_id IS NOT NULL AND task_id IS NOT NULL)",
            name="ck_branch_association_target",
        ),
        sa.CheckConstraint(
            "repository_id > 0 AND length(ref) > 0", name="ck_branch_association_identity"
        ),
    )
    op.create_index(
        "uq_branch_association_pbi",
        "branch_associations",
        ["product_id", "repository_id", "ref", "pbi_id"],
        unique=True,
        postgresql_where=sa.text("pbi_id IS NOT NULL"),
    )
    op.create_index(
        "uq_branch_association_task",
        "branch_associations",
        ["product_id", "repository_id", "ref", "spec_id", "task_id"],
        unique=True,
        postgresql_where=sa.text("task_id IS NOT NULL"),
    )


def downgrade() -> None:
    """Do not silently discard user-created associations."""
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM branch_associations)")):
        raise RuntimeError("Branch associations cannot be discarded")
    op.drop_table("branch_associations")
