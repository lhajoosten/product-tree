"""Allow a promise and a target date without changing existing release scope."""

import sqlalchemy as sa
from alembic import op

revision = "0036_release_plan"
down_revision = "0035_sprint_closure"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing plans retain their names and membership."""
    op.add_column("releases", sa.Column("promise", sa.Text()))
    op.add_column("releases", sa.Column("target_date", sa.Date()))
    op.add_column(
        "releases", sa.Column("version", sa.Integer(), server_default="0", nullable=False)
    )


def downgrade() -> None:
    """Return to name-only planning."""
    op.drop_column("releases", "version")
    op.drop_column("releases", "target_date")
    op.drop_column("releases", "promise")
