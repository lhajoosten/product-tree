"""One-use reset links and durable password change notices."""

import sqlalchemy as sa
from alembic import op

revision = "0019_password_reset"
down_revision = "0018_recovery_codes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Track only digests of reset links."""
    op.create_table(
        "password_resets",
        sa.Column("digest", sa.LargeBinary(), primary_key=True),
        sa.Column(
            "account_id", sa.Uuid(), sa.ForeignKey("accounts.id"), nullable=False, index=True
        ),
        sa.Column("version", sa.Uuid(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
    )
    op.add_column(
        "recovery_notices",
        sa.Column("password_changed", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    """Remove obsolete reset state and notices unknown to older workers."""
    op.execute("DELETE FROM recovery_notices WHERE password_changed")
    op.drop_column("recovery_notices", "password_changed")
    op.drop_table("password_resets")
