"""Add structural work and release scope."""

import sqlalchemy as sa
from alembic import op

revision = "0003_product_tree"
down_revision = "0002_workspace_products"
branch_labels = None
depends_on = None


def _item(table: str, *columns: sa.schema.SchemaItem) -> None:
    op.create_table(
        table,
        sa.Column("product_id", sa.Uuid(), sa.ForeignKey("products.id"), primary_key=True),
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(120), nullable=False),
        *columns,
    )


def upgrade() -> None:
    """Keep structural and planning references local to each product."""
    op.add_column(
        "products", sa.Column("icon", sa.String(24), nullable=False, server_default="box")
    )
    _item("releases")
    _item("epics")
    _item(
        "features",
        sa.Column("epic_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(["product_id", "epic_id"], ["epics.product_id", "epics.id"]),
    )
    for table, parent in (("epics", "epic_id"), ("features", "feature_id")):
        op.create_table(
            f"release_{table}",
            sa.Column("product_id", sa.Uuid(), primary_key=True),
            sa.Column("release_id", sa.Uuid(), primary_key=True),
            sa.Column(parent, sa.Uuid(), primary_key=True),
            sa.ForeignKeyConstraint(
                ["product_id", "release_id"], ["releases.product_id", "releases.id"]
            ),
            sa.ForeignKeyConstraint(["product_id", parent], [f"{table}.product_id", f"{table}.id"]),
        )
    _item(
        "pbis",
        sa.Column("feature_id", sa.Uuid(), nullable=False),
        sa.Column("release_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(
            ["product_id", "feature_id"], ["features.product_id", "features.id"]
        ),
        sa.ForeignKeyConstraint(
            ["product_id", "release_id", "feature_id"],
            [
                "release_features.product_id",
                "release_features.release_id",
                "release_features.feature_id",
            ],
        ),
    )


def downgrade() -> None:
    """Remove planning data in reverse dependency order."""
    for table in ("pbis", "release_features", "release_epics", "features", "epics", "releases"):
        op.drop_table(table)
    op.drop_column("products", "icon")
