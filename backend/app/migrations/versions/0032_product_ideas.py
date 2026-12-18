"""Record product ideas separately from ranked work."""

import sqlalchemy as sa
from alembic import op

revision = "0032_product_ideas"
down_revision = "0031_specification_versions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Preserve each change and its attribution."""
    op.create_table(
        "idea_versions",
        sa.Column("product_id", sa.Uuid(), sa.ForeignKey("products.id"), primary_key=True),
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("revision", sa.Integer(), primary_key=True),
        sa.Column("author_id", sa.Uuid(), nullable=False),
        sa.Column("actor_id", sa.Uuid(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.clock_timestamp(),
            nullable=False,
        ),
        sa.Column("action", sa.String(12), nullable=False),
        sa.Column("title", sa.String(120), nullable=False),
        sa.Column("source", sa.String(240), nullable=False),
        sa.Column("context", sa.Text(), nullable=False),
    )


def downgrade() -> None:
    """Remove idea history."""
    op.drop_table("idea_versions")
