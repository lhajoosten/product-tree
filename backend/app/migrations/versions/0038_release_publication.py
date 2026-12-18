"""Reserve verified publication history for the provider reconciler."""

import sqlalchemy as sa
from alembic import op

revision = "0038_release_publication"
down_revision = "0037_release_acceptance"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """No existing release is presumed published."""
    op.add_column("releases", sa.Column("publication_record", sa.Text()))


def downgrade() -> None:
    """Avoid discarding publication records."""
    if op.get_bind().scalar(
        sa.text("SELECT EXISTS (SELECT 1 FROM releases WHERE publication_record IS NOT NULL)")
    ):
        raise RuntimeError("Publication history cannot be discarded")
    op.drop_column("releases", "publication_record")
