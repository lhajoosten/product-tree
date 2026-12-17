"""Durable account facts."""

from datetime import datetime
from uuid import UUID, uuid4

from app.platform.database import Base
from sqlalchemy import DateTime, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column


class Account(Base):
    """An application identity independent of its passkeys and workspaces."""

    __tablename__ = "accounts"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(120))
    disabled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class VerifiedEmail(Base):
    """Only proven addresses participate in global uniqueness."""

    __tablename__ = "verified_emails"

    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    address: Mapped[str] = mapped_column(String(254), unique=True)
    verified_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
