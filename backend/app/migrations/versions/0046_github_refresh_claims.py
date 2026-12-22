"""Add durable one-use credential generation reservations."""

import sqlalchemy as sa
from alembic import op

revision = "0046_github_refresh_claims"
down_revision = "0045_github_pending_consent"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Preserve refresh reservations across worker restarts."""
    op.create_table(
        "github_credential_refresh_claims",
        sa.Column(
            "reference",
            sa.Uuid(),
            sa.ForeignKey("github_credential_material.reference"),
            primary_key=True,
        ),
        sa.Column("generation", sa.Uuid(), primary_key=True),
        sa.Column("claim_id", sa.Uuid(), nullable=False, unique=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    """Do not discard evidence that a refresh may have been sent."""
    if op.get_bind().scalar(
        sa.text("SELECT EXISTS (SELECT 1 FROM github_credential_refresh_claims)")
    ):
        raise RuntimeError("GitHub refresh claims cannot be discarded")
    op.drop_table("github_credential_refresh_claims")
