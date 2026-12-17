"""One-time backup codes for restricted recovery."""

import sqlalchemy as sa
from alembic import op

revision = "0018_recovery_codes"
down_revision = "0017_password_challenges"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Store no plaintext or reversible backup code material."""
    op.create_table(
        "recovery_codes",
        sa.Column("digest", sa.LargeBinary(), primary_key=True),
        sa.Column(
            "account_id", sa.Uuid(), sa.ForeignKey("accounts.id"), nullable=False, index=True
        ),
        sa.Column("generation", sa.Uuid(), nullable=False),
    )


def downgrade() -> None:
    """Invalidate issued backup codes."""
    op.drop_table("recovery_codes")
