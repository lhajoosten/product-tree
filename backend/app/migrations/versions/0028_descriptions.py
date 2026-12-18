"""Optional context for existing and newly created work."""

import sqlalchemy as sa
from alembic import op

revision = "0028_descriptions"
down_revision = "0027_product_undo"
branch_labels = None
depends_on = None

_FIELDS = {
    "products": ("purpose", "objective"),
    "epics": ("problem", "outcome", "measure"),
    "features": ("capability", "scope", "exclusions", "rules", "examples"),
}


def upgrade() -> None:
    """Name-only items need no backfill."""
    for table, fields in _FIELDS.items():
        for field in fields:
            op.add_column(table, sa.Column(field, sa.Text(), nullable=True))


def downgrade() -> None:
    """Retain the original tree and planning data."""
    for table, fields in _FIELDS.items():
        for field in fields:
            op.drop_column(table, field)
