"""Count rejected guesses on the pending email proof itself."""

import sqlalchemy as sa
from alembic import op

revision = "0013_email_attempts"
down_revision = "0012_profile_email"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing long tokens cannot match the new keyed numeric proofs."""
    op.add_column(
        "pending_emails",
        sa.Column("failed_attempts", sa.Integer(), nullable=False, server_default="0"),
    )


def downgrade() -> None:
    """Remove only the guess counter."""
    op.drop_column("pending_emails", "failed_attempts")
