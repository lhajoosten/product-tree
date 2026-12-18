"""Retain the exact human-authorized release scope."""

import sqlalchemy as sa
from alembic import op

revision = "0037_release_acceptance"
down_revision = "0036_release_plan"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """No existing release is presumed accepted."""
    op.add_column("releases", sa.Column("acceptance_record", sa.Text()))


def downgrade() -> None:
    """Avoid discarding authorization records."""
    if op.get_bind().scalar(
        sa.text("SELECT EXISTS (SELECT 1 FROM releases WHERE acceptance_record IS NOT NULL)")
    ):
        raise RuntimeError("Accepted release history cannot be discarded")
    op.drop_column("releases", "acceptance_record")
