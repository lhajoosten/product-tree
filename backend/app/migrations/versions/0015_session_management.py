"""Stable management handles and coarse browser labels for active sessions."""

import sqlalchemy as sa
from alembic import op

revision = "0015_sessions"
down_revision = "0014_passkeys"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Preserve existing sessions without guessing device details."""
    op.add_column(
        "browser_sessions",
        sa.Column(
            "management_id", sa.Uuid(), nullable=False, server_default=sa.text("gen_random_uuid()")
        ),
    )
    op.create_unique_constraint(
        "uq_browser_sessions_management_id", "browser_sessions", ["management_id"]
    )
    op.add_column(
        "browser_sessions",
        sa.Column("device", sa.String(64), nullable=False, server_default="Browser"),
    )


def downgrade() -> None:
    """Retain all sessions and their original lifetimes."""
    op.drop_constraint("uq_browser_sessions_management_id", "browser_sessions", type_="unique")
    op.drop_column("browser_sessions", "management_id")
    op.drop_column("browser_sessions", "device")
