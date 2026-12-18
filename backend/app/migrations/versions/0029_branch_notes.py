"""Questions and decisions with a one-way resolution."""

import sqlalchemy as sa
from alembic import op

revision = "0029_branch_notes"
down_revision = "0028_descriptions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """No synthetic activity for existing branches."""
    op.create_table(
        "branch_notes",
        sa.Column("product_id", sa.Uuid(), primary_key=True),
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("epic_id", sa.Uuid()),
        sa.Column("feature_id", sa.Uuid()),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("actor_id", sa.Uuid(), sa.ForeignKey("accounts.id"), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.clock_timestamp(),
            nullable=False,
        ),
        sa.Column("resolved_by", sa.Uuid(), sa.ForeignKey("accounts.id")),
        sa.Column("resolved_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(["product_id", "epic_id"], ["epics.product_id", "epics.id"]),
        sa.ForeignKeyConstraint(
            ["product_id", "feature_id"], ["features.product_id", "features.id"]
        ),
        sa.CheckConstraint("(epic_id IS NULL) <> (feature_id IS NULL)", name="ck_note_branch"),
        sa.CheckConstraint(
            "(resolved_at IS NULL) = (resolved_by IS NULL)", name="ck_note_resolution"
        ),
    )


def downgrade() -> None:
    """Remove notes without changing the product tree."""
    op.drop_table("branch_notes")
