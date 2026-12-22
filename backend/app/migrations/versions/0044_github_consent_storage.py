"""Store one-use consent state and encrypted GitHub user credentials."""

import sqlalchemy as sa
from alembic import op

revision = "0044_github_consent_storage"
down_revision = "0043_pull_request_operations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Add empty consent and credential stores without activating a provider."""
    op.create_table(
        "github_consents",
        sa.Column("digest", sa.LargeBinary(), primary_key=True),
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
        sa.Column("verifier_ciphertext", sa.LargeBinary(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "product_id"], ["products.workspace_id", "products.id"]
        ),
        sa.CheckConstraint(
            "action IN ('select_repository', 'authorize_user')", name="ck_github_consent_action"
        ),
    )
    op.create_index("ix_github_consents_expires_at", "github_consents", ["expires_at"])
    op.create_table(
        "github_credential_material",
        sa.Column(
            "reference",
            sa.Uuid(),
            sa.ForeignKey("github_credential_references.reference"),
            primary_key=True,
        ),
        sa.Column("generation", sa.Uuid(), nullable=False),
        sa.Column("key_id", sa.String(64), nullable=False),
        sa.Column("access_ciphertext", sa.LargeBinary(), nullable=False),
        sa.Column("refresh_ciphertext", sa.LargeBinary()),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("refresh_expires_at", sa.DateTime(timezone=True)),
    )


def downgrade() -> None:
    """Do not discard in-progress consent or stored credentials."""
    if op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM github_consents UNION ALL SELECT 1 FROM github_credential_material)"
        )
    ):
        raise RuntimeError("GitHub consent or credential records cannot be discarded")
    op.drop_table("github_credential_material")
    op.drop_table("github_consents")
