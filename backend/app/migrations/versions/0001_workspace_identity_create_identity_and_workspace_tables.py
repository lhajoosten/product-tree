"""Create identity and workspace tables

Revision ID: 0001_workspace_identity
Revises: base
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0001_workspace_identity"
down_revision: str | tuple[str, ...] | None = None
branch_labels: tuple[str, ...] | None = None
depends_on: str | tuple[str, ...] | None = None


def upgrade() -> None:
    """Apply the schema change."""
    op.create_table(
        "accounts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("disabled_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "identity_attempt_windows",
        sa.Column("kind", sa.String(length=24), nullable=False),
        sa.Column("peer", sa.LargeBinary(), nullable=False),
        sa.Column("window_start", sa.DateTime(timezone=True), nullable=False),
        sa.Column("count", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("kind", "peer", "window_start"),
    )
    op.create_table(
        "recovery_notices",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("recipient", sa.String(length=254), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["account_id"], ["accounts.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "webauthn_ceremonies",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column(
            "kind",
            sa.Enum(
                "REGISTER",
                "SIGN_IN",
                "REAUTHENTICATE",
                name="ceremonykind",
                native_enum=False,
                create_constraint=True,
            ),
            nullable=False,
        ),
        sa.Column("challenge", sa.LargeBinary(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=True),
        sa.Column("account_name", sa.String(length=120), nullable=True),
        sa.Column("grant_digest", sa.LargeBinary(), nullable=True),
        sa.Column("session_digest", sa.LargeBinary(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_webauthn_ceremonies_expires_at"),
        "webauthn_ceremonies",
        ["expires_at"],
        unique=False,
    )
    op.create_table(
        "workspaces",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "browser_sessions",
        sa.Column("digest", sa.LargeBinary(), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["account_id"],
            ["accounts.id"],
        ),
        sa.PrimaryKeyConstraint("digest"),
    )
    op.create_index(
        op.f("ix_browser_sessions_account_id"), "browser_sessions", ["account_id"], unique=False
    )
    op.create_index(
        op.f("ix_browser_sessions_created_at"), "browser_sessions", ["created_at"], unique=False
    )
    op.create_table(
        "identity_grants",
        sa.Column("digest", sa.LargeBinary(), nullable=False),
        sa.Column(
            "kind",
            sa.Enum(
                "BOOTSTRAP",
                "INVITE",
                "RECOVERY",
                name="grantkind",
                native_enum=False,
                create_constraint=True,
            ),
            nullable=False,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=True),
        sa.Column("issuer_id", sa.Uuid(), nullable=True),
        sa.Column("workspace_id", sa.Uuid(), nullable=True),
        sa.Column(
            "role",
            sa.Enum(
                "OWNER", "EDITOR", "VIEWER", name="role", native_enum=False, create_constraint=True
            ),
            nullable=True,
        ),
        sa.Column("notification_address", sa.String(length=254), nullable=True),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.CheckConstraint(
            "(kind = 'BOOTSTRAP' AND account_id IS NULL AND workspace_id IS NULL AND issuer_id IS NULL AND role IS NULL AND notification_address IS NULL) OR (kind = 'INVITE' AND account_id IS NULL AND workspace_id IS NOT NULL AND issuer_id IS NOT NULL AND role IS NOT NULL AND notification_address IS NULL) OR (kind = 'RECOVERY' AND account_id IS NOT NULL AND workspace_id IS NULL AND issuer_id IS NULL AND role IS NULL AND notification_address IS NOT NULL)",
            name="identity_grant_scope",
        ),
        sa.ForeignKeyConstraint(
            ["account_id"],
            ["accounts.id"],
        ),
        sa.ForeignKeyConstraint(
            ["issuer_id"],
            ["accounts.id"],
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
        ),
        sa.PrimaryKeyConstraint("digest"),
    )
    op.create_index(
        op.f("ix_identity_grants_account_id"), "identity_grants", ["account_id"], unique=False
    )
    op.create_index(
        op.f("ix_identity_grants_expires_at"), "identity_grants", ["expires_at"], unique=False
    )
    op.create_index(
        op.f("ix_identity_grants_issuer_id"), "identity_grants", ["issuer_id"], unique=False
    )
    op.create_table(
        "passkeys",
        sa.Column("id", sa.LargeBinary(), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("public_key", sa.LargeBinary(), nullable=False),
        sa.Column("sign_count", sa.BigInteger(), nullable=False),
        sa.ForeignKeyConstraint(
            ["account_id"],
            ["accounts.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_passkeys_account_id"), "passkeys", ["account_id"], unique=False)
    op.create_table(
        "workspace_memberships",
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column(
            "role",
            sa.Enum(
                "OWNER", "EDITOR", "VIEWER", name="role", native_enum=False, create_constraint=True
            ),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["account_id"],
            ["accounts.id"],
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
        ),
        sa.PrimaryKeyConstraint("workspace_id", "account_id"),
    )
    op.create_index(
        op.f("ix_workspace_memberships_account_id"),
        "workspace_memberships",
        ["account_id"],
        unique=False,
    )


def downgrade() -> None:
    """Reverse the schema change."""
    op.drop_index(op.f("ix_workspace_memberships_account_id"), table_name="workspace_memberships")
    op.drop_table("workspace_memberships")
    op.drop_index(op.f("ix_passkeys_account_id"), table_name="passkeys")
    op.drop_table("passkeys")
    op.drop_index(op.f("ix_identity_grants_issuer_id"), table_name="identity_grants")
    op.drop_index(op.f("ix_identity_grants_expires_at"), table_name="identity_grants")
    op.drop_index(op.f("ix_identity_grants_account_id"), table_name="identity_grants")
    op.drop_table("identity_grants")
    op.drop_index(op.f("ix_browser_sessions_created_at"), table_name="browser_sessions")
    op.drop_index(op.f("ix_browser_sessions_account_id"), table_name="browser_sessions")
    op.drop_table("browser_sessions")
    op.drop_table("workspaces")
    op.drop_index(op.f("ix_webauthn_ceremonies_expires_at"), table_name="webauthn_ceremonies")
    op.drop_table("webauthn_ceremonies")
    op.drop_table("recovery_notices")
    op.drop_table("identity_attempt_windows")
    op.drop_table("accounts")
