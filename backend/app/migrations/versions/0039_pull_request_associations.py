"""Persist scoped references to existing GitHub pull requests."""

import sqlalchemy as sa
from alembic import op

revision = "0039_pr_associations"
down_revision = "0038_release_publication"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Create links without inventing associations for existing work."""
    op.create_table(
        "pull_request_associations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("product_id", sa.Uuid(), sa.ForeignKey("products.id"), nullable=False),
        sa.Column("pbi_id", sa.Uuid()),
        sa.Column("spec_id", sa.Uuid()),
        sa.Column("task_id", sa.Uuid()),
        sa.Column("repository_id", sa.BigInteger(), nullable=False),
        sa.Column("number", sa.BigInteger(), nullable=False),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.ForeignKeyConstraint(["product_id", "pbi_id"], ["pbis.product_id", "pbis.id"]),
        sa.ForeignKeyConstraint(
            ["spec_id", "task_id"], ["pbi_tasks.spec_id", "pbi_tasks.id"], onupdate="CASCADE"
        ),
        sa.CheckConstraint(
            "(pbi_id IS NOT NULL AND spec_id IS NULL AND task_id IS NULL) OR (pbi_id IS NULL AND spec_id IS NOT NULL AND task_id IS NOT NULL)",
            name="ck_pr_association_target",
        ),
        sa.CheckConstraint("repository_id > 0 AND number > 0", name="ck_pr_association_identity"),
        sa.CheckConstraint("kind IN ('implements', 'related')", name="ck_pr_association_kind"),
    )
    op.create_index(
        "uq_pr_association_pbi",
        "pull_request_associations",
        ["product_id", "repository_id", "number", "pbi_id"],
        unique=True,
        postgresql_where=sa.text("pbi_id IS NOT NULL"),
    )
    op.create_index(
        "uq_pr_association_task",
        "pull_request_associations",
        ["product_id", "repository_id", "number", "spec_id", "task_id"],
        unique=True,
        postgresql_where=sa.text("task_id IS NOT NULL"),
    )


def downgrade() -> None:
    """Do not silently discard user-created associations."""
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM pull_request_associations)")):
        raise RuntimeError("Pull request associations cannot be discarded")
    op.drop_table("pull_request_associations")
