"""One-use password challenges, distinct from authenticated sessions."""

import sqlalchemy as sa
from alembic import op

revision = "0017_password_challenges"
down_revision = "0016_password_methods"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Bind the password proof to a browser and credential version."""
    op.create_table(
        "password_challenges",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "account_id", sa.Uuid(), sa.ForeignKey("accounts.id"), nullable=False, index=True
        ),
        sa.Column("version", sa.Uuid(), nullable=False),
        sa.Column("browser_digest", sa.LargeBinary(), nullable=False),
        sa.Column("session_digest", sa.LargeBinary()),
        sa.Column("purpose", sa.String(20), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
    )


def downgrade() -> None:
    """Discard unfinished password challenges."""
    op.drop_table("password_challenges")
