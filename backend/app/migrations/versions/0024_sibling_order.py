"""Keep default alphabetical order until a sibling group is arranged."""

import sqlalchemy as sa
from alembic import op

revision = "0024_sibling_order"
down_revision = "0023_owner_bootstrap"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """New and moved items follow explicitly ordered siblings."""
    for table in ("epics", "features", "pbi_tasks"):
        op.add_column(table, sa.Column("sort_index", sa.Integer(), nullable=True))


def downgrade() -> None:
    """Restore alphabetical display without changing product priority."""
    for table in ("epics", "features", "pbi_tasks"):
        op.drop_column(table, "sort_index")
