"""Bind first-run links to a browser and permanently record completed setup."""

import sqlalchemy as sa
from alembic import op

revision = "0023_owner_bootstrap"
down_revision = "0022_email_invitations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing accounts, including suspended accounts, permanently close bootstrap."""
    op.create_table(
        "bootstrap_state",
        sa.Column("singleton", sa.Boolean(), primary_key=True),
        sa.CheckConstraint("singleton", name="ck_bootstrap_singleton"),
    )
    op.execute("INSERT INTO bootstrap_state SELECT true WHERE EXISTS (SELECT 1 FROM accounts)")
    op.add_column("enrollments", sa.Column("workspace_name", sa.String(120)))
    op.add_column(
        "identity_grants",
        sa.Column("owner_link", sa.Boolean(), nullable=False, server_default="false"),
    )
    op.create_check_constraint(
        "ck_owner_link",
        "identity_grants",
        "NOT owner_link OR (kind='bootstrap' AND requires_email)",
    )


def downgrade() -> None:
    """Retire links before removing browser-bound first-run setup."""
    op.execute("DELETE FROM identity_grants WHERE owner_link")
    op.drop_constraint("ck_owner_link", "identity_grants", type_="check")
    op.drop_column("identity_grants", "owner_link")
    op.drop_column("enrollments", "workspace_name")
    op.drop_table("bootstrap_state")
