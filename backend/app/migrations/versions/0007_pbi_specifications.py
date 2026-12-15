"""Add optional PBI specifications, tasks and criterion links."""

import sqlalchemy as sa
from alembic import op

revision = "0007_pbi_specifications"
down_revision = "0006_backlog_priority"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """A shared specification key keeps all task links within one PBI."""
    op.create_table(
        "pbi_specifications",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("product_id", sa.Uuid(), nullable=False),
        sa.Column("pbi_id", sa.Uuid(), nullable=False),
        sa.UniqueConstraint("product_id", "pbi_id"),
        sa.ForeignKeyConstraint(["product_id", "pbi_id"], ["pbis.product_id", "pbis.id"]),
        sa.Column("revision", sa.Integer(), nullable=False),
        *(
            sa.Column(field, sa.Text(), nullable=False)
            for field in ("goal", "scope", "rules", "examples", "questions")
        ),
    )
    op.create_table(
        "pbi_criteria",
        sa.Column("spec_id", sa.Uuid(), sa.ForeignKey("pbi_specifications.id"), primary_key=True),
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.UniqueConstraint("spec_id", "position"),
    )
    op.create_table(
        "pbi_tasks",
        sa.Column("spec_id", sa.Uuid(), sa.ForeignKey("pbi_specifications.id"), primary_key=True),
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("change", sa.Text(), nullable=False),
        sa.Column("limits", sa.Text(), nullable=False),
    )
    op.create_table(
        "task_criteria",
        sa.Column("spec_id", sa.Uuid(), primary_key=True),
        sa.Column("task_id", sa.Uuid(), primary_key=True),
        sa.Column("criterion_id", sa.Uuid(), primary_key=True),
        sa.ForeignKeyConstraint(["spec_id", "task_id"], ["pbi_tasks.spec_id", "pbi_tasks.id"]),
        sa.ForeignKeyConstraint(
            ["spec_id", "criterion_id"], ["pbi_criteria.spec_id", "pbi_criteria.id"]
        ),
    )


def downgrade() -> None:
    """Remove draft details without dropping their parent PBIs."""
    for table in ("task_criteria", "pbi_tasks", "pbi_criteria", "pbi_specifications"):
        op.drop_table(table)
