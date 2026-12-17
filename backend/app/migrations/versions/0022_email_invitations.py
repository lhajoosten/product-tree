"""Address new invitations without altering outstanding codes."""

import sqlalchemy as sa
from alembic import op

revision = "0022_email_invitations"
down_revision = "0021_shared_registration"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Add opaque owner management IDs and delivery status."""
    op.add_column("identity_grants", sa.Column("invitation_id", sa.Uuid(), unique=True))
    op.add_column("identity_grants", sa.Column("recipient", sa.String(254)))
    op.add_column("identity_grants", sa.Column("delivery", sa.String(12)))
    op.create_check_constraint(
        "ck_addressed_invitation",
        "identity_grants",
        "(invitation_id IS NULL AND recipient IS NULL AND delivery IS NULL) "
        "OR (kind='invite' AND requires_email AND invitation_id IS NOT NULL "
        "AND recipient IS NOT NULL AND delivery IS NOT NULL AND delivery IN "
        "('pending','sent','failed'))",
    )


def downgrade() -> None:
    """Remove addressed grants before dropping their mailbox restriction."""
    op.execute("DELETE FROM identity_grants WHERE invitation_id IS NOT NULL")
    op.drop_constraint("ck_addressed_invitation", "identity_grants", type_="check")
    op.drop_column("identity_grants", "delivery")
    op.drop_column("identity_grants", "recipient")
    op.drop_column("identity_grants", "invitation_id")
