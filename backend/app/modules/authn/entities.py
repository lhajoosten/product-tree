"""Durable account and credential records."""

from datetime import datetime
from typing import get_args
from uuid import UUID, uuid4

from app.modules.authn.contracts import CeremonyKind, Delivery, GrantKind
from app.modules.authz.public import ROLES, Role
from app.platform.database import Base
from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, String, text
from sqlalchemy.orm import Mapped, mapped_column


class Passkey(Base):
    """Public verification material for a registered authenticator."""

    __tablename__ = "passkeys"

    id: Mapped[bytes] = mapped_column(primary_key=True)
    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"), index=True)
    public_key: Mapped[bytes]
    sign_count: Mapped[int] = mapped_column(BigInteger)
    management_id: Mapped[UUID] = mapped_column(
        unique=True, server_default=text("gen_random_uuid()")
    )
    label: Mapped[str] = mapped_column(String(120), server_default="Passkey")
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Session(Base):
    """An opaque, revocable browser session stored by token digest."""

    __tablename__ = "browser_sessions"

    digest: Mapped[bytes] = mapped_column(primary_key=True)
    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    management_id: Mapped[UUID] = mapped_column(
        unique=True, server_default=text("gen_random_uuid()")
    )
    device: Mapped[str] = mapped_column(String(64), server_default="Browser")
    verified_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Grant(Base):
    """An expiring, single-use enrollment, invitation, or recovery token."""

    __tablename__ = "identity_grants"
    digest: Mapped[bytes] = mapped_column(primary_key=True)
    invitation_id: Mapped[UUID | None] = mapped_column(unique=True)
    recipient: Mapped[str | None] = mapped_column(String(254))
    delivery: Mapped[Delivery | None] = mapped_column(String(12))
    installation_digest: Mapped[bytes | None]
    requires_email: Mapped[bool] = mapped_column(server_default="false")
    kind: Mapped[GrantKind] = mapped_column(String(24))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    account_id: Mapped[UUID | None] = mapped_column(ForeignKey("accounts.id"), index=True)
    issuer_id: Mapped[UUID | None] = mapped_column(ForeignKey("accounts.id"), index=True)
    workspace_id: Mapped[UUID | None] = mapped_column(ForeignKey("workspaces.id"))
    role: Mapped[Role | None] = mapped_column(String(24))
    notification_address: Mapped[str | None] = mapped_column(String(254))
    attempts: Mapped[int] = mapped_column(default=0)

    @property
    def first_run(self) -> bool:
        """Browser-only grants have no redeemable CLI code."""
        return self.installation_digest is not None

    __table_args__ = (
        CheckConstraint("installation_digest IS NULL OR kind='bootstrap'", name="ck_first_run"),
        CheckConstraint(
            "(invitation_id IS NULL AND recipient IS NULL AND delivery IS NULL) "
            "OR (kind='invite' AND requires_email AND invitation_id IS NOT NULL "
            "AND recipient IS NOT NULL AND delivery IS NOT NULL AND delivery IN "
            "('pending','sent','failed'))",
            name="ck_addressed_invitation",
        ),
        CheckConstraint(role.in_(ROLES), name="ck_identity_grants_role"),
        CheckConstraint(kind.in_(get_args(GrantKind.__value__)), name="ck_identity_grants_kind"),
        CheckConstraint(
            "(kind = 'bootstrap' AND account_id IS NULL AND workspace_id IS NULL"
            " AND issuer_id IS NULL AND role IS NULL AND notification_address IS NULL)"
            " OR (kind = 'invite' AND account_id IS NULL AND workspace_id IS NOT NULL"
            " AND issuer_id IS NOT NULL AND role IS NOT NULL AND notification_address IS NULL)"
            " OR (kind = 'recovery' AND account_id IS NOT NULL AND workspace_id IS NULL"
            " AND issuer_id IS NULL AND role IS NULL AND notification_address IS NOT NULL)",
            name="identity_grant_scope",
        ),
    )


class Ceremony(Base):
    """One-use challenges bound to their grant or browser session."""

    __tablename__ = "webauthn_ceremonies"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    kind: Mapped[CeremonyKind] = mapped_column(String(24))
    challenge: Mapped[bytes]
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    account_id: Mapped[UUID | None]
    account_name: Mapped[str | None] = mapped_column(String(120))
    grant_digest: Mapped[bytes | None]
    session_digest: Mapped[bytes | None]

    __table_args__ = (
        CheckConstraint(
            kind.in_(get_args(CeremonyKind.__value__)), name="ck_webauthn_ceremonies_kind"
        ),
    )


class RecoveryNotice(Base):
    """A queued notification for a passkey or verified address change."""

    __tablename__ = "recovery_notices"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"))
    recipient: Mapped[str] = mapped_column(String(254))
    password_changed: Mapped[bool] = mapped_column(server_default="false")
    email_changed: Mapped[bool] = mapped_column(server_default="false")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AttemptWindow(Base):
    """A shared attempt counter across workers and restarts."""

    __tablename__ = "identity_attempt_windows"

    kind: Mapped[str] = mapped_column(String(24), primary_key=True)
    peer: Mapped[bytes] = mapped_column(primary_key=True)
    window_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    count: Mapped[int]


class PendingEmail(Base):
    """One replaceable verification per account. Pending claims reserve no address."""

    __tablename__ = "pending_emails"

    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    address: Mapped[str] = mapped_column(String(254))
    proof_digest: Mapped[bytes]
    failed_attempts: Mapped[int] = mapped_column(server_default="0")
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class PasswordMethod(Base):
    """Only confirmed password and authenticator pairs can authenticate."""

    __tablename__ = "password_methods"
    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    version: Mapped[UUID]
    password_hash: Mapped[str]
    encrypted_seed: Mapped[bytes]
    last_step: Mapped[int] = mapped_column(BigInteger)


class PendingAuthenticator(Base):
    """One replaceable setup per account, bound to the initiating browser."""

    __tablename__ = "pending_authenticators"
    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    setup_id: Mapped[UUID]
    session_id: Mapped[UUID]
    encrypted_seed: Mapped[bytes]
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int]


class PasswordChallenge(Base):
    """Short-lived proof of password, separate from browser sessions."""

    __tablename__ = "password_challenges"
    id: Mapped[UUID] = mapped_column(primary_key=True)
    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"), index=True)
    version: Mapped[UUID]
    browser_digest: Mapped[bytes]
    session_digest: Mapped[bytes | None]
    purpose: Mapped[str] = mapped_column(String(20))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int]


class RecoveryCode(Base):
    """High-entropy backup values are stored only as digests."""

    __tablename__ = "recovery_codes"
    digest: Mapped[bytes] = mapped_column(primary_key=True)
    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"), index=True)
    generation: Mapped[UUID]


class PasswordReset(Base):
    """Expiring link bound to the exact password method that requested it."""

    __tablename__ = "password_resets"
    digest: Mapped[bytes] = mapped_column(primary_key=True)
    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"), index=True)
    version: Mapped[UUID]
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int]


class RecoveryLink(Base):
    """Mailbox proof bound to a single set of backup codes."""

    __tablename__ = "recovery_links"
    digest: Mapped[bytes] = mapped_column(primary_key=True)
    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"), index=True)
    generation: Mapped[UUID]
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Enrollment(Base):
    """Restricted to a single browser and deleted with its expiring grant."""

    __tablename__ = "enrollments"
    grant_digest: Mapped[bytes] = mapped_column(
        ForeignKey("identity_grants.digest", ondelete="CASCADE"), primary_key=True
    )
    workspace_name: Mapped[str | None] = mapped_column(String(120))
    browser_digest: Mapped[bytes] = mapped_column(unique=True)
    id: Mapped[UUID]
    name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str | None] = mapped_column(String(254))
    bound_email: Mapped[str | None] = mapped_column(String(254))
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    existing_id: Mapped[UUID | None]
    proof_digest: Mapped[bytes | None]
    setup_id: Mapped[UUID | None]
    encrypted_seed: Mapped[bytes | None]
    challenge_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column(default=0)


class BootstrapState(Base):
    """One installation-wide record survives grant pruning and account suspension."""

    __tablename__ = "bootstrap_state"
    singleton: Mapped[bool] = mapped_column(primary_key=True)
    __table_args__ = (CheckConstraint("singleton", name="ck_bootstrap_singleton"),)


class UsedInstallationSecret(Base):
    """Rotation and expiry must not make an old installation secret usable again."""

    __tablename__ = "used_installation_secrets"
    digest: Mapped[bytes] = mapped_column(primary_key=True)
