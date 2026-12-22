"""Record conservative outcomes of credential refresh attempts."""

import sqlalchemy as sa
from alembic import op

revision = "0047_github_refresh_status"
down_revision = "0046_github_refresh_claims"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing claims have unknown outcome and must never be reused."""
    op.add_column(
        "github_credential_refresh_claims",
        sa.Column("status", sa.String(16), nullable=False, server_default="unknown"),
    )
    op.create_check_constraint(
        "ck_github_refresh_claim_status",
        "github_credential_refresh_claims",
        "status IN ('pending', 'unknown', 'rate_limited', 'rejected', 'completed')",
    )


def downgrade() -> None:
    """Do not discard outcome evidence for existing claims."""
    if op.get_bind().scalar(
        sa.text("SELECT EXISTS (SELECT 1 FROM github_credential_refresh_claims)")
    ):
        raise RuntimeError("GitHub refresh outcomes cannot be discarded")
    op.drop_constraint(
        "ck_github_refresh_claim_status", "github_credential_refresh_claims", type_="check"
    )
    op.drop_column("github_credential_refresh_claims", "status")
