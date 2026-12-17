"""Bind first-run setup to a browser and permanently record completed setup."""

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
    op.create_table(
        "used_installation_secrets", sa.Column("digest", sa.LargeBinary(), primary_key=True)
    )
    op.add_column("identity_grants", sa.Column("installation_digest", sa.LargeBinary()))
    op.create_check_constraint(
        "ck_first_run", "identity_grants", "installation_digest IS NULL OR kind='bootstrap'"
    )


def downgrade() -> None:
    """Retire browser grants before removing first-run setup."""
    op.execute("DELETE FROM identity_grants WHERE installation_digest IS NOT NULL")
    op.drop_constraint("ck_first_run", "identity_grants", type_="check")
    op.drop_column("identity_grants", "installation_digest")
    op.drop_table("used_installation_secrets")
    op.drop_column("enrollments", "workspace_name")
    op.drop_table("bootstrap_state")
