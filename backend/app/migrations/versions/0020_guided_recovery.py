"""Expiring email proofs for guided recovery."""

import sqlalchemy as sa
from alembic import op

revision = "0020_guided_recovery"
down_revision = "0019_password_reset"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Track only digests of recovery links."""
    op.create_table(
        "recovery_links",
        sa.Column("digest", sa.LargeBinary(), primary_key=True),
        sa.Column(
            "account_id", sa.Uuid(), sa.ForeignKey("accounts.id"), nullable=False, index=True
        ),
        sa.Column("generation", sa.Uuid(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    """Discard pending email proofs."""
    op.drop_table("recovery_links")
