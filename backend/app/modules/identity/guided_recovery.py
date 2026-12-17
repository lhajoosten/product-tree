"""Prove mailbox access and redeem one backup for a replacement grant."""

from app.modules.identity import mail
from app.modules.identity.attempts import limit_attempts
from app.modules.identity.entities import Account, RecoveryCode, RecoveryLink, VerifiedEmail
from app.modules.identity.exceptions import AuthenticationFailed, EmailDeliveryFailed
from app.modules.identity.grants import issue_recovery
from app.modules.identity.recovery_codes import redeem_code
from app.modules.identity.secrets import RECOVERY_LIMIT, digest, issue_secret, now
from app.platform.database import transaction
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker


async def _issue(db: AsyncSession, email: str) -> str | None:
    async with transaction(db):
        account = await db.scalar(
            select(VerifiedEmail.account_id).where(VerifiedEmail.address == email)
        )
        if account is None:
            return None
        owner = await db.get(Account, account, with_for_update=True)
        current = await db.get(VerifiedEmail, account)
        generation = await db.scalar(
            select(RecoveryCode.generation).where(RecoveryCode.account_id == account)
        )
        if (
            not owner
            or owner.disabled_at
            or not current
            or current.address != email
            or generation is None
        ):
            return None
        token, key = issue_secret()
        db.add(
            RecoveryLink(
                digest=key,
                account_id=account,
                generation=generation,
                expires_at=now() + RECOVERY_LIMIT,
            )
        )
        return token


async def deliver_link(sessions: async_sessionmaker[AsyncSession], email: str, origin: str) -> None:
    """Perform lookup and delivery after sending the same response for every address."""
    async with sessions() as db:
        token = await _issue(db, email)
        if token:
            try:
                await mail.send_recovery_link(email, origin + "/recover#" + token)
            except EmailDeliveryFailed:
                async with transaction(db):
                    await db.execute(
                        delete(RecoveryLink).where(RecoveryLink.digest == digest(token))
                    )


async def redeem(db: AsyncSession, peer: str, token: str, code: str) -> str:
    """Consume both proofs under the account lock without signing in."""
    await limit_attempts(db, "recover-peer", peer, limit=20)
    await limit_attempts(db, "recover-proof", token, limit=5)
    key = digest(token)
    async with transaction(db):
        account = await db.scalar(select(RecoveryLink.account_id).where(RecoveryLink.digest == key))
        if account is None:
            raise AuthenticationFailed()
        owner = await db.get(Account, account, with_for_update=True)
        link = await db.get(RecoveryLink, key)
        current = await db.get(VerifiedEmail, account)
        generation = await db.scalar(
            select(RecoveryCode.generation).where(RecoveryCode.account_id == account)
        )
        if (
            not owner
            or owner.disabled_at
            or not link
            or link.expires_at <= now()
            or not current
            or generation != link.generation
        ):
            raise AuthenticationFailed()
        await redeem_code(db, account, code)
        await db.execute(delete(RecoveryLink).where(RecoveryLink.account_id == account))
        return await issue_recovery(db, account, current.address)
