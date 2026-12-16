"""Bind product grants to current membership and preserve decisions."""

import sqlalchemy as sa
from alembic import op

revision = "0009_product_roles"
down_revision = "0008_sprint_planning"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Constrain both sides of each grant to the same workspace."""
    role = sa.Enum(
        "DEVELOPER",
        "TECHNICAL_REVIEWER",
        "VERIFIER",
        "PRODUCT_APPROVER",
        "BASELINE_APPROVER",
        name="productrole",
        native_enum=False,
        create_constraint=True,
    )
    op.create_unique_constraint("uq_product_scope", "products", ["workspace_id", "id"])
    op.create_table(
        "product_grants",
        sa.Column("workspace_id", sa.Uuid(), primary_key=True),
        sa.Column("product_id", sa.Uuid(), primary_key=True),
        sa.Column("member_id", sa.Uuid(), primary_key=True),
        sa.Column("role", role, primary_key=True),
        sa.ForeignKeyConstraint(
            ["workspace_id", "product_id"], ["products.workspace_id", "products.id"]
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id", "member_id"],
            ["workspace_memberships.workspace_id", "workspace_memberships.account_id"],
            ondelete="CASCADE",
        ),
    )
    op.create_table(
        "product_grant_changes",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("product_id", sa.Uuid(), nullable=False),
        sa.Column("member_id", sa.Uuid(), nullable=False),
        sa.Column("actor_id", sa.Uuid(), nullable=False),
        sa.Column("role", role, nullable=False),
        sa.Column("granted", sa.Boolean(), nullable=False),
        sa.Column(
            "changed_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )


def downgrade() -> None:
    """Remove role data without changing membership."""
    op.drop_table("product_grant_changes")
    op.drop_table("product_grants")
    op.drop_constraint("uq_product_scope", "products", type_="unique")
