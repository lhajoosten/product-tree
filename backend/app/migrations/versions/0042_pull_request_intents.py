"""Persist reviewed pull request intents without creating provider resources."""

import sqlalchemy as sa
from alembic import op

revision = "0042_pull_request_intents"
down_revision = "0041_branch_associations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Add the durable intent ledger."""
    op.create_table(
        "pull_request_intents",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("product_id", sa.Uuid(), sa.ForeignKey("products.id"), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("pbi_id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid()),
        sa.Column("repository_id", sa.BigInteger(), nullable=False),
        sa.Column("connection_revision", sa.Uuid()),
        sa.Column("authorization_revision", sa.Uuid()),
        sa.Column("head_ref", sa.String(255), nullable=False),
        sa.Column("head_sha", sa.String(40), nullable=False),
        sa.Column("base_ref", sa.String(255), nullable=False),
        sa.Column("title", sa.String(256), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("state", sa.String(10), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("repository_id > 0", name="ck_pr_intent_repository"),
        sa.CheckConstraint("kind IN ('implements', 'related')", name="ck_pr_intent_kind"),
        sa.CheckConstraint("state IN ('pending', 'stale', 'canceled')", name="ck_pr_intent_state"),
    )
    op.create_index(
        "uq_pr_intent_pending_target",
        "pull_request_intents",
        ["product_id", "repository_id", "head_ref", "base_ref"],
        unique=True,
        postgresql_where=sa.text("state = 'pending'"),
    )


def downgrade() -> None:
    """Do not silently discard reviewed intents."""
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM pull_request_intents)")):
        raise RuntimeError("Pull request intents cannot be discarded")
    op.drop_table("pull_request_intents")
