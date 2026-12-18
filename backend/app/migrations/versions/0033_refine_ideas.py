"""Retain the outcome and original destination for safe refinement retries."""

import sqlalchemy as sa
from alembic import op

revision = "0033_refine_ideas"
down_revision = "0032_product_ideas"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Previous versions remain unlinked."""
    op.add_column("idea_versions", sa.Column("pbi_id", sa.Uuid()))
    op.add_column("idea_versions", sa.Column("created_in", sa.Uuid()))
    op.create_foreign_key(
        "fk_idea_outcome", "idea_versions", "pbis", ["product_id", "pbi_id"], ["product_id", "id"]
    )


def downgrade() -> None:
    """Preserve the ranked work and source idea."""
    op.drop_constraint("fk_idea_outcome", "idea_versions", type_="foreignkey")
    op.execute("DELETE FROM idea_versions WHERE action='refine'")
    op.drop_column("idea_versions", "created_in")
    op.drop_column("idea_versions", "pbi_id")
