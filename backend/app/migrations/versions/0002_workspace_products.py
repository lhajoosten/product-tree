"""Create workspace products with case-insensitive names.

Revision ID: 0002_workspace_products
Revises: 0001_workspace_identity
"""

import sqlalchemy as sa
from alembic import op

revision = "0002_workspace_products"
down_revision = "0001_workspace_identity"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Add the product root without changing existing workspaces."""
    op.create_table(
        "products",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("workspace_id", sa.Uuid(), sa.ForeignKey("workspaces.id"), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
    )
    op.create_index(
        "uq_products_workspace_name",
        "products",
        ["workspace_id", sa.text("lower(btrim(name))")],
        unique=True,
    )


def downgrade() -> None:
    """Remove products and their index."""
    op.drop_table("products")
