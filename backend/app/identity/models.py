"""Durable identity and workspace records."""

from datetime import datetime
from enum import StrEnum
from uuid import UUID, uuid4

from app.platform.database import Base
from sqlalchemy import BigInteger, CheckConstraint, DateTime, Enum, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column


class Role(StrEnum):
    """Permissions attached to a workspace membership."""

    OWNER = "owner"
    EDITOR = "editor"
    VIEWER = "viewer"


class GrantKind(StrEnum):
    """The operation authorized by a one-time grant."""

    BOOTSTRAP = "bootstrap"
    INVITE = "invite"
    RECOVERY = "recovery"


class RegistrationPurpose(StrEnum):
    """The operation the user selected before presenting a grant."""

    ENROLLMENT = "enrollment"
    RECOVERY = "recovery"


class CeremonyKind(StrEnum):
    """Mutually exclusive uses of a WebAuthn challenge."""

    REGISTER = "register"
    SIGN_IN = "sign_in"
    REAUTHENTICATE = "reauthenticate"


class Account(Base):
    """An application identity independent of its passkeys and workspaces."""

    __tablename__ = "accounts"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(120))
    disabled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Workspace(Base):
    """The resource and membership boundary."""

    __tablename__ = "workspaces"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(120))


class Membership(Base):
    """A single role per account and workspace."""

    __tablename__ = "workspace_memberships"

    workspace_id: Mapped[UUID] = mapped_column(ForeignKey("workspaces.id"), primary_key=True)
    account_id: Mapped[UUID] = mapped_column(
        ForeignKey("accounts.id"), primary_key=True, index=True
    )
    role: Mapped[Role] = mapped_column(Enum(Role, native_enum=False, create_constraint=True))


class Passkey(Base):
    """Public verification material for a registered authenticator."""

    __tablename__ = "passkeys"

    id: Mapped[bytes] = mapped_column(primary_key=True)
    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"), index=True)
    public_key: Mapped[bytes]
    sign_count: Mapped[int] = mapped_column(BigInteger)


class Session(Base):
    """An opaque, revocable browser session stored by token digest."""

    __tablename__ = "browser_sessions"

    digest: Mapped[bytes] = mapped_column(primary_key=True)
    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    verified_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Grant(Base):
    """An expiring, single-use enrollment, invitation, or recovery token."""

    __tablename__ = "identity_grants"
    __table_args__ = (
        CheckConstraint(
            "(kind = 'BOOTSTRAP' AND account_id IS NULL AND workspace_id IS NULL"
            " AND issuer_id IS NULL AND role IS NULL AND notification_address IS NULL)"
            " OR (kind = 'INVITE' AND account_id IS NULL AND workspace_id IS NOT NULL"
            " AND issuer_id IS NOT NULL AND role IS NOT NULL AND notification_address IS NULL)"
            " OR (kind = 'RECOVERY' AND account_id IS NOT NULL AND workspace_id IS NULL"
            " AND issuer_id IS NULL AND role IS NULL AND notification_address IS NOT NULL)",
            name="identity_grant_scope",
        ),
    )

    digest: Mapped[bytes] = mapped_column(primary_key=True)
    kind: Mapped[GrantKind] = mapped_column(
        Enum(GrantKind, native_enum=False, create_constraint=True)
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    account_id: Mapped[UUID | None] = mapped_column(ForeignKey("accounts.id"), index=True)
    issuer_id: Mapped[UUID | None] = mapped_column(ForeignKey("accounts.id"), index=True)
    workspace_id: Mapped[UUID | None] = mapped_column(ForeignKey("workspaces.id"))
    role: Mapped[Role | None] = mapped_column(Enum(Role, native_enum=False, create_constraint=True))
    notification_address: Mapped[str | None] = mapped_column(String(254))
    attempts: Mapped[int] = mapped_column(default=0)


class Ceremony(Base):
    """One-use challenges bound to their grant or browser session."""

    __tablename__ = "webauthn_ceremonies"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    kind: Mapped[CeremonyKind] = mapped_column(
        Enum(CeremonyKind, native_enum=False, create_constraint=True)
    )
    challenge: Mapped[bytes]
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    account_id: Mapped[UUID | None]
    account_name: Mapped[str | None] = mapped_column(String(120))
    grant_digest: Mapped[bytes | None]
    session_digest: Mapped[bytes | None]


class RecoveryNotice(Base):
    """A delivery record committed with successful credential replacement."""

    __tablename__ = "recovery_notices"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"))
    recipient: Mapped[str] = mapped_column(String(254))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AttemptWindow(Base):
    """A shared attempt counter across workers and restarts."""

    __tablename__ = "identity_attempt_windows"

    kind: Mapped[str] = mapped_column(String(24), primary_key=True)
    peer: Mapped[bytes] = mapped_column(primary_key=True)
    window_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    count: Mapped[int]
