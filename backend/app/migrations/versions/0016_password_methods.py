"""Store only encrypted authenticator seeds and confirmed password hashes."""

import sqlalchemy as sa
from alembic import op

revision = "0016_password_methods"
down_revision = "0015_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Separate enrollment state from usable credentials."""
    op.create_table(
        "password_methods",
        sa.Column("account_id", sa.Uuid(), sa.ForeignKey("accounts.id"), primary_key=True),
        sa.Column("version", sa.Uuid(), nullable=False),
        sa.Column("password_hash", sa.String(), nullable=False),
        sa.Column("encrypted_seed", sa.LargeBinary(), nullable=False),
        sa.Column("last_step", sa.BigInteger(), nullable=False),
    )
    op.create_table(
        "pending_authenticators",
        sa.Column("account_id", sa.Uuid(), sa.ForeignKey("accounts.id"), primary_key=True),
        sa.Column("setup_id", sa.Uuid(), nullable=False),
        sa.Column("session_id", sa.Uuid(), nullable=False),
        sa.Column("encrypted_seed", sa.LargeBinary(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
    )


def downgrade() -> None:
    """Do not strand accounts with no remaining passkey."""
    if op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT FROM password_methods m WHERE NOT EXISTS (SELECT FROM passkeys p WHERE p.account_id=m.account_id))"
        )
    ):
        raise RuntimeError("Add passkeys before dropping password methods")
    op.drop_table("pending_authenticators")
    op.drop_table("password_methods")
