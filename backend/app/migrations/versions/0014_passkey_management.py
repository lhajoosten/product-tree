"""Private management identifiers, labels and usage history for passkeys."""

import sqlalchemy as sa
from alembic import op

revision = "0014_passkeys"
down_revision = "0013_email_attempts"
branch_labels = None
depends_on = None

_CHECK = "ck_webauthn_ceremonies_kind"
_TABLE = "webauthn_ceremonies"


def upgrade() -> None:
    """Preserve existing credentials without inventing timestamps."""
    op.add_column(
        "passkeys",
        sa.Column(
            "management_id", sa.Uuid(), nullable=False, server_default=sa.text("gen_random_uuid()")
        ),
    )
    op.create_unique_constraint("uq_passkeys_management_id", "passkeys", ["management_id"])
    op.add_column(
        "passkeys", sa.Column("label", sa.String(120), nullable=False, server_default="Passkey")
    )
    op.add_column("passkeys", sa.Column("created_at", sa.DateTime(timezone=True)))
    op.add_column("passkeys", sa.Column("last_used_at", sa.DateTime(timezone=True)))
    op.drop_constraint(_CHECK, _TABLE, type_="check")
    op.create_check_constraint(
        _CHECK, _TABLE, "kind IN ('register', 'sign_in', 'reauthenticate', 'add_passkey')"
    )


def downgrade() -> None:
    """Discard only pending add challenges and management metadata."""
    op.execute("DELETE FROM webauthn_ceremonies WHERE kind = 'add_passkey'")
    op.drop_constraint(_CHECK, _TABLE, type_="check")
    op.create_check_constraint(_CHECK, _TABLE, "kind IN ('register', 'sign_in', 'reauthenticate')")
    op.drop_constraint("uq_passkeys_management_id", "passkeys", type_="unique")
    for field in ("last_used_at", "created_at", "label", "management_id"):
        op.drop_column("passkeys", field)
