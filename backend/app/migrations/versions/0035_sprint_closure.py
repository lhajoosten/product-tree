"""Keep closed sprint outcomes independent from live membership."""

import sqlalchemy as sa
from alembic import op

revision = "0035_sprint_closure"
down_revision = "0034_sprint_plans"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing plans have no closure."""
    op.add_column("sprints", sa.Column("closure_record", sa.Text()))
    op.drop_constraint("ck_sprint_state", "sprints", type_="check")
    op.create_check_constraint(
        "ck_sprint_state",
        "sprints",
        "(state IN ('planned','active') AND closure_record IS NULL) OR (state='closed' AND closure_record IS NOT NULL)",
    )


def downgrade() -> None:
    """Reject downgrades that would discard history."""
    op.drop_constraint("ck_sprint_state", "sprints", type_="check")
    op.create_check_constraint("ck_sprint_state", "sprints", "state IN ('planned','active')")
    op.drop_column("sprints", "closure_record")
