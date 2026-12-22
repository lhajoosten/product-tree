"""Add encrypted short-lived pending GitHub consent results."""

import sqlalchemy as sa
from alembic import op

revision = "0045_github_pending_consent"
down_revision = "0044_github_consent_storage"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Store encrypted pending results without enabling a provider."""
    op.create_table(
        "github_pending_consents",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("product_id", sa.Uuid(), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("session_id", sa.Uuid(), nullable=False),
        sa.Column("app_id", sa.BigInteger(), nullable=False),
        sa.Column("client_id", sa.String(200), nullable=False),
        sa.Column("action", sa.String(24), nullable=False),
        sa.Column("connection_revision", sa.Uuid()),
        sa.Column("authorization_revision", sa.Uuid()),
        sa.Column("key_id", sa.String(64), nullable=False),
        sa.Column("ciphertext", sa.LargeBinary(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "product_id"], ["products.workspace_id", "products.id"]
        ),
        sa.CheckConstraint(
            "action IN ('select_repository', 'authorize_user')", name="ck_github_pending_action"
        ),
    )
    op.create_index(
        "ix_github_pending_consents_expires_at", "github_pending_consents", ["expires_at"]
    )


def downgrade() -> None:
    """Avoid silently discarding active pending results."""
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM github_pending_consents)")):
        raise RuntimeError("Pending GitHub consent records cannot be discarded")
    op.drop_table("github_pending_consents")
