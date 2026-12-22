"""Record a durable claim before attempting a provider write."""

import sqlalchemy as sa
from alembic import op

revision = "0043_pull_request_operations"
down_revision = "0042_pull_request_intents"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Create one permanent operation record per intent."""
    op.create_table(
        "pull_request_operations",
        sa.Column(
            "intent_id", sa.Uuid(), sa.ForeignKey("pull_request_intents.id"), primary_key=True
        ),
        sa.Column("state", sa.String(16), nullable=False),
        sa.Column("provider_id", sa.BigInteger()),
        sa.Column("number", sa.BigInteger()),
        sa.CheckConstraint(
            "state IN ('unknown', 'blocked', 'conflict', 'created', 'reconciled')",
            name="ck_pr_operation_state",
        ),
        sa.CheckConstraint(
            "(provider_id IS NULL AND number IS NULL) OR (provider_id IS NOT NULL AND number IS NOT NULL AND provider_id > 0 AND number > 0)",
            name="ck_pr_operation_identity",
        ),
    )


def downgrade() -> None:
    """Preserve evidence of requests that may have reached the provider."""
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM pull_request_operations)")):
        raise RuntimeError("Pull request operations cannot be discarded")
    op.drop_table("pull_request_operations")
