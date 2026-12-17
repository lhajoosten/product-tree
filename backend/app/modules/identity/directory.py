"""Account facts and mutations under the caller's transaction."""

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from app.modules.identity.entities import Account, VerifiedEmail
from app.modules.identity.exceptions import (
    AuthenticationFailed,
    AuthenticationRequired,
    EmailUnavailable,
)
from sqlalchemy import Select, delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import Subquery


@dataclass(frozen=True)
class AccountInfo:
    """An account record conveys no proof of authentication."""

    id: UUID
    name: str
    disabled_at: datetime | None


async def has_accounts(db: AsyncSession) -> bool:
    """Check under the installation advisory lock."""
    return await db.scalar(select(Account.id).limit(1)) is not None


async def lock_account(db: AsyncSession, account_id: UUID) -> AccountInfo | None:
    """Lock before accessing session, grant or credential state."""
    row = (
        await db.execute(
            select(Account.id, Account.name, Account.disabled_at)
            .where(Account.id == account_id)
            .with_for_update()
        )
    ).one_or_none()
    return AccountInfo(*row) if row else None


async def active_account(db: AsyncSession, account_id: UUID) -> AccountInfo:
    """Require a live account while retaining the lock."""
    account = await lock_account(db, account_id)
    if account is None or account.disabled_at is not None:
        raise AuthenticationRequired()
    return account


async def enroll_account(db: AsyncSession, account_id: UUID, name: str) -> None:
    """Materialize the account before enrollment callbacks."""
    db.add(Account(id=account_id, name=name))
    await db.flush()


async def rename_account(db: AsyncSession, account_id: UUID, name: str) -> None:
    """Update the account already locked by session verification."""
    account = await db.get_one(Account, account_id)
    account.name = name


async def set_disabled_at(db: AsyncSession, account_id: UUID, value: datetime | None) -> None:
    """Change status under the caller's account lock."""
    account = await db.get_one(Account, account_id)
    account.disabled_at = value


async def verified_address(db: AsyncSession, account_id: UUID) -> str | None:
    """Read the current address, including after a transaction boundary."""
    return await db.scalar(
        select(VerifiedEmail.address).where(VerifiedEmail.account_id == account_id)
    )


def account_for_email(address: str) -> Select[tuple[UUID]]:
    """Resolve a candidate only. Recheck ownership under lock before use."""
    return select(VerifiedEmail.account_id).where(VerifiedEmail.address == address)


async def assign_address(
    db: AsyncSession, account_id: UUID, address: str, verified_at: datetime
) -> str | None:
    """Swap a verified address atomically and return the previous recipient."""
    previous = await db.scalar(
        delete(VerifiedEmail)
        .where(VerifiedEmail.account_id == account_id)
        .returning(VerifiedEmail.address)
    )
    assigned = await db.scalar(
        insert(VerifiedEmail)
        .values(account_id=account_id, address=address, verified_at=verified_at)
        .on_conflict_do_nothing(index_elements=[VerifiedEmail.address])
        .returning(VerifiedEmail.account_id)
    )
    if assigned is None:
        raise EmailUnavailable()
    return previous


async def check_issuer(db: AsyncSession, issuer_id: UUID) -> None:
    """Read issuer status after the workspace lock without acquiring a second account lock."""
    issuer = await db.get(Account, issuer_id)
    if issuer is None or issuer.disabled_at is not None:
        raise AuthenticationFailed()


def account_directory() -> Subquery:
    """Project just member IDs and display names for a scoped membership join."""
    return select(Account.id, Account.name).subquery()
