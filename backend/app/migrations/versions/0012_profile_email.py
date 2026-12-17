"""Add optional verified mailboxes and single-use pending proofs without backfill."""

import sqlalchemy as sa
from alembic import op

revision = "0012_profile_email"
down_revision = "0011_execution"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Leave existing accounts and recovery notification records untouched."""
    op.add_column(
        "recovery_notices",
        sa.Column("email_changed", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.create_table(
        "verified_emails",
        sa.Column("account_id", sa.Uuid(), sa.ForeignKey("accounts.id"), primary_key=True),
        sa.Column("address", sa.String(254), nullable=False, unique=True),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "pending_emails",
        sa.Column("account_id", sa.Uuid(), sa.ForeignKey("accounts.id"), primary_key=True),
        sa.Column("address", sa.String(254), nullable=False),
        sa.Column("proof_digest", sa.LargeBinary(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    """Remove only the profile email records."""
    op.drop_column("recovery_notices", "email_changed")
    op.drop_table("pending_emails")
    op.drop_table("verified_emails")
