"""Recipient-bound workspace grants. Only the delivery task sees the bearer link."""

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from uuid import UUID, uuid4

from app.modules.authn import mail
from app.modules.authn.attempts import count_attempt
from app.modules.authn.contracts import Delivery
from app.modules.authn.entities import Grant
from app.modules.authn.exceptions import EmailDeliveryFailed
from app.modules.authn.proofs.grants import mail_enabled
from app.modules.authn.secrets import digest, issue_secret, now
from app.modules.authz.public import Role
from app.modules.identity.public import IdentityConflict
from app.platform.database import transaction
from sqlalchemy import Select, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker


@dataclass(frozen=True)
class PendingInvitation:
    """Management IDs cannot be exchanged for membership."""

    id: UUID
    email: str
    role: Role
    expires_at: datetime
    delivery: Delivery


@dataclass(frozen=True)
class InvitationDirectory:
    """Keep revocation available even if mail is temporarily disabled."""

    enabled: bool
    pending: list[PendingInvitation]


def _pending(workspace: UUID) -> Select[tuple[Grant]]:
    return select(Grant).where(
        Grant.workspace_id == workspace, Grant.invitation_id.is_not(None), Grant.expires_at > now()
    )


async def pending_invitations(db: AsyncSession, workspace: UUID) -> InvitationDirectory:
    """Only enumerate live grants for the authorized workspace."""
    rows = await db.scalars(_pending(workspace).order_by(Grant.expires_at))
    return InvitationDirectory(
        mail_enabled(),
        [
            PendingInvitation(
                row.invitation_id, row.recipient, row.role, row.expires_at, row.delivery
            )
            for row in rows
            if row.invitation_id and row.recipient and row.role and row.delivery
        ],
    )


async def remove_invitation(
    db: AsyncSession, workspace: UUID, identifier: UUID
) -> tuple[str, Role]:
    """Invalidate the old link and enrollment before issuing a replacement."""
    row = await db.scalar(
        _pending(workspace).where(Grant.invitation_id == identifier).with_for_update()
    )
    if not row or not row.recipient or not row.role:
        raise IdentityConflict()
    await db.delete(row)
    await db.flush()
    return row.recipient, row.role


@dataclass(frozen=True)
class InvitationMail:
    """Ephemeral work scheduled only after committing the owner transaction."""

    email: str = field(repr=False)
    token: str = field(repr=False)

    async def deliver(self, sessions: async_sessionmaker[AsyncSession], origin: str) -> None:
        """A late delivery result must never activate a superseded grant."""
        status: Delivery = "sent"
        try:
            await mail.send_invitation(self.email, origin + "/enroll#" + self.token)
        except EmailDeliveryFailed:
            status = "failed"
        async with sessions() as db, transaction(db):
            await db.execute(
                update(Grant)
                .where(Grant.digest == digest(self.token), Grant.delivery == "pending")
                .values(delivery=status)
            )


async def queue_invitation(
    db: AsyncSession, workspace: UUID, issuer: UUID, email: str, role: Role
) -> InvitationMail:
    """Issue a one-hour grant under the owner workspace lock without looking up accounts."""
    if not mail_enabled() or await db.scalar(_pending(workspace).where(Grant.recipient == email)):
        raise IdentityConflict()
    await count_attempt(db, "invite-owner", str(issuer), limit=20)
    await count_attempt(db, "invite-recipient", email.casefold(), limit=5)
    token, key = issue_secret()
    db.add(
        Grant(
            kind="invite",
            digest=key,
            invitation_id=uuid4(),
            recipient=email,
            delivery="pending",
            requires_email=True,
            workspace_id=workspace,
            issuer_id=issuer,
            role=role,
            expires_at=now() + timedelta(hours=1),
        )
    )
    return InvitationMail(email, token)
