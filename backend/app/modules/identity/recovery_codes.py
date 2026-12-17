"""One-time backup codes. Redemption is internal to restricted recovery."""

from base64 import b32encode
from dataclasses import dataclass, field
from secrets import token_bytes
from uuid import UUID, uuid4

from app.modules.identity.directory import active_account
from app.modules.identity.entities import RecoveryCode
from app.modules.identity.exceptions import AuthenticationFailed, IdentityConflict
from app.modules.identity.repositories import require_fresh, verify_session
from app.modules.identity.secrets import digest
from app.platform.database import transaction
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession


@dataclass(frozen=True)
class CodeStatus:
    """The count and version are the only durable information visible to users."""

    account_id: UUID
    remaining: int
    generation: UUID | None


@dataclass(frozen=True)
class IssuedCodes:
    """Transient receipt, never returned by status or session endpoints."""

    generation: UUID
    codes: list[str] = field(repr=False)


def _new_code() -> str:
    # 160 independent bits, grouped for manual transcription.
    value = b32encode(token_bytes(20)).decode()
    return "-".join(value[i : i + 8] for i in range(0, len(value), 8))


def _digest(code: str) -> bytes:
    return digest("backup:" + code.replace("-", "").replace(" ", "").upper())


async def _status(db: AsyncSession, account: UUID) -> CodeStatus:
    rows = (
        await db.scalars(select(RecoveryCode.generation).where(RecoveryCode.account_id == account))
    ).all()
    return CodeStatus(account, len(rows), rows[0] if rows else None)


async def code_status(db: AsyncSession, token: str | None) -> CodeStatus:
    """Never return individual digests or plaintext in normal account reads."""
    async with transaction(db):
        principal = await verify_session(db, token)
        return await _status(db, principal.id)


async def issue_codes(
    db: AsyncSession, token: str | None, expected: UUID, generation: UUID | None
) -> IssuedCodes:
    """Replace a reviewed set under the account lock. A retry must refresh first."""
    async with transaction(db):
        principal = await verify_session(db, token)
        require_fresh(principal)
        if principal.id != expected or (await _status(db, expected)).generation != generation:
            raise IdentityConflict()
        await db.execute(delete(RecoveryCode).where(RecoveryCode.account_id == expected))
        return stage_codes(db, expected)


def stage_codes(db: AsyncSession, expected: UUID) -> IssuedCodes:
    """Create the replacement set after deleting previous codes under the account lock."""
    receipt = IssuedCodes(uuid4(), [_new_code() for _ in range(10)])
    db.add_all(
        [
            RecoveryCode(digest=_digest(code), account_id=expected, generation=receipt.generation)
            for code in receipt.codes
        ]
    )
    return receipt


async def redeem_code(db: AsyncSession, account: UUID, code: str) -> None:
    """Consume only within the caller's restricted recovery transaction. Never issue a session."""
    await active_account(db, account)
    consumed = await db.scalar(
        delete(RecoveryCode)
        .where(RecoveryCode.account_id == account, RecoveryCode.digest == _digest(code))
        .returning(RecoveryCode.account_id)
    )
    if consumed is None:
        raise AuthenticationFailed()
