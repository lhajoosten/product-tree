"""Browser-bound registration for newly issued grants."""

import sqlalchemy as sa
from alembic import op

revision = "0021_shared_registration"
down_revision = "0020_guided_recovery"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Preserve the terms of outstanding grants."""
    op.add_column(
        "identity_grants",
        sa.Column("requires_email", sa.Boolean(), nullable=False, server_default="false"),
    )
    op.create_table(
        "enrollments",
        sa.Column(
            "grant_digest",
            sa.LargeBinary(),
            sa.ForeignKey("identity_grants.digest", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("browser_digest", sa.LargeBinary(), nullable=False, unique=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("email", sa.String(254)),
        sa.Column("bound_email", sa.String(254)),
        sa.Column("verified_at", sa.DateTime(timezone=True)),
        sa.Column("existing_id", sa.Uuid()),
        sa.Column("proof_digest", sa.LargeBinary()),
        sa.Column("setup_id", sa.Uuid()),
        sa.Column("encrypted_seed", sa.LargeBinary()),
        sa.Column("challenge_expires_at", sa.DateTime(timezone=True)),
        sa.Column("attempts", sa.Integer(), nullable=False),
    )


def downgrade() -> None:
    """Invalidate protected grants before removing their verification requirement."""
    op.execute("DELETE FROM identity_grants WHERE requires_email")
    op.drop_table("enrollments")
    op.drop_column("identity_grants", "requires_email")
