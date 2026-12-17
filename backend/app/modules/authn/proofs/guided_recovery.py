"""Prove mailbox access and redeem one backup for a replacement grant."""

from app.modules.authn import mail
from app.modules.authn.attempts import limit_attempts
from app.modules.authn.entities import RecoveryCode, RecoveryLink
from app.modules.authn.exceptions import EmailDeliveryFailed
from app.modules.authn.proofs.grants import issue_recovery
from app.modules.authn.proofs.recovery_codes import redeem_code
from app.modules.authn.secrets import RECOVERY_LIMIT, digest, issue_secret, now
from app.modules.identity.public import (
    AuthenticationFailed,
    account_for_email,
    lock_account,
    verified_address,
)
from app.platform.database import transaction
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker


async def _issue(db: AsyncSession, email: str) -> str | None:
    async with transaction(db):
        account = await db.scalar(account_for_email(email))
        if account is None:
            return None
        owner = await lock_account(db, account)
        current = await verified_address(db, account)
        generation = await db.scalar(
            select(RecoveryCode.generation).where(RecoveryCode.account_id == account)
        )
        if not owner or owner.disabled_at or not current or current != email or generation is None:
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
        owner = await lock_account(db, account)
        link = await db.get(RecoveryLink, key)
        current = await verified_address(db, account)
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
        return await issue_recovery(db, account, current)
