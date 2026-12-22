"""Store selected GitHub connections and opaque per-user grant references."""

import sqlalchemy as sa
from alembic import op

revision = "0040_github_connections"
down_revision = "0039_pr_associations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing products and users start disconnected."""
    op.create_table(
        "github_connections",
        sa.Column("workspace_id", sa.Uuid(), primary_key=True),
        sa.Column("product_id", sa.Uuid(), primary_key=True),
        sa.Column("app_id", sa.BigInteger(), nullable=False),
        sa.Column("installation_id", sa.BigInteger(), nullable=False),
        sa.Column("repository_id", sa.BigInteger(), nullable=False),
        sa.Column("owner", sa.String(100), nullable=False),
        sa.Column("repository", sa.String(100), nullable=False),
        sa.Column("revision", sa.Uuid(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "product_id"], ["products.workspace_id", "products.id"]
        ),
        sa.CheckConstraint(
            "app_id > 0 AND installation_id > 0 AND repository_id > 0",
            name="ck_github_connection_ids",
        ),
    )
    op.create_table(
        "github_credential_references",
        sa.Column("reference", sa.Uuid(), primary_key=True),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("product_id", sa.Uuid(), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("authorization_revision", sa.Uuid(), nullable=False),
        sa.UniqueConstraint(
            "workspace_id",
            "product_id",
            "account_id",
            "reference",
            name="uq_github_credential_scope",
        ),
    )
    op.create_table(
        "github_authorizations",
        sa.Column("workspace_id", sa.Uuid(), primary_key=True),
        sa.Column("product_id", sa.Uuid(), primary_key=True),
        sa.Column("account_id", sa.Uuid(), primary_key=True),
        sa.Column("connection_revision", sa.Uuid(), nullable=False),
        sa.Column("github_user_id", sa.BigInteger(), nullable=False),
        sa.Column("credential_ref", sa.Uuid(), nullable=False),
        sa.Column("revision", sa.Uuid(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "product_id"],
            ["github_connections.workspace_id", "github_connections.product_id"],
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id", "product_id", "account_id", "credential_ref"],
            [
                "github_credential_references.workspace_id",
                "github_credential_references.product_id",
                "github_credential_references.account_id",
                "github_credential_references.reference",
            ],
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id", "account_id"],
            ["workspace_memberships.workspace_id", "workspace_memberships.account_id"],
            ondelete="CASCADE",
        ),
        sa.CheckConstraint("github_user_id > 0", name="ck_github_authorization_user"),
    )


def downgrade() -> None:
    """Do not discard connection choices or credential references."""
    if op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM github_connections UNION ALL SELECT 1 FROM github_credential_references)"
        )
    ):
        raise RuntimeError("GitHub connection records cannot be discarded")
    op.drop_table("github_authorizations")
    op.drop_table("github_credential_references")
    op.drop_table("github_connections")
