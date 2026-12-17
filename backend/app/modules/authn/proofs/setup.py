"""Short-lived, browser-bound setup. A grant authorizes no account reads before proof."""

import hmac
from dataclasses import dataclass, field
from datetime import timedelta
from secrets import compare_digest, randbelow
from typing import Literal
from uuid import UUID, uuid4

from app.modules.authn import mail
from app.modules.authn.attempts import limit_attempts
from app.modules.authn.contracts import Invitation, WorkspaceOperations
from app.modules.authn.entities import Enrollment, Grant
from app.modules.authn.exceptions import AuthenticationFailed, AuthenticationRateLimited
from app.modules.authn.methods.password_setup import available
from app.modules.authn.proofs.email_verification import verification_key
from app.modules.authn.proofs.grants import current_grant
from app.modules.authn.proofs.installation import claim
from app.modules.authn.repositories import verify_session
from app.modules.authn.secrets import digest, issue_secret, now
from app.modules.authz.public import Role
from app.modules.identity.public import IdentityConflict, account_for_email, verified_address
from app.platform.database import transaction
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


@dataclass(frozen=True)
class SetupStatus:
    """Safe projection for a single browser, including the authorized destination."""

    phase: Literal["legacy", "email", "code", "method", "existing", "name"]
    workspace: str
    role: Role
    id: UUID | None = None
    email: str | None = None
    password_enabled: bool = False
    workspace_id: UUID | None = None
    first_owner: bool = False


@dataclass(frozen=True)
class Setup:
    """All writes require both the restricted cookie and the displayed setup identifier."""

    db: AsyncSession
    workspaces: WorkspaceOperations
    binding: str = field(repr=False)

    async def lock(
        self, identifier: UUID | None, *, prompt: bool = False
    ) -> tuple[Grant, Enrollment]:
        """Serialize on the grant before refreshing any pending state."""
        browser = digest(self.binding)
        key = await self.db.scalar(
            select(Enrollment.grant_digest).where(Enrollment.browser_digest == browser)
        )
        if key is None:
            raise AuthenticationFailed()
        grant = await current_grant(self.db, key, self.workspaces, start_ceremony=prompt)
        row = await self.db.get(Enrollment, key, populate_existing=True)
        if (
            not (grant.requires_email or grant.first_run)
            or row is None
            or row.browser_digest != browser
            or (identifier is not None and row.id != identifier)
        ):
            raise AuthenticationFailed()
        return grant, row

    async def status(self, grant: Grant, row: Enrollment | None) -> SetupStatus:
        """Resolve existing accounts only after proof and never link them automatically."""
        name = await self.workspaces.destination(self.db, grant.workspace_id)
        role = grant.role or "owner"
        if row is None:
            return SetupStatus("legacy", name, role)
        if grant.first_run and not grant.requires_email:
            return await _new_account_status(grant, row, name, role)
        if row.verified_at is None or row.email is None:
            return SetupStatus(
                "code" if row.proof_digest and row.challenge_expires_at else "email",
                name,
                role,
                row.id,
                row.email,
                first_owner=grant.first_run,
            )
        if row.existing_id is None:
            row.existing_id = await self.db.scalar(account_for_email(row.email))
        if row.existing_id is not None:
            return SetupStatus(
                "existing", name, role, row.id, row.email, workspace_id=grant.workspace_id
            )
        return await _new_account_status(grant, row, name, role)

    async def install(self, secret: str | None) -> tuple[SetupStatus, str, int]:
        """Consume the secret only when a restricted browser binding can be committed."""
        async with transaction(self.db):
            grant = await claim(self.db, secret)
            return await self._bind_browser(grant, None, None)

    async def start(self, token: str, name: str | None) -> tuple[SetupStatus, str | None, int]:
        """Manual codes and invitations cannot open a browser-only installation grant."""
        async with transaction(self.db):
            grant = await current_grant(self.db, digest(token), self.workspaces)
            if grant.first_run or grant.kind == "recovery" or (not grant.recipient and not name):
                raise AuthenticationFailed()
            if not grant.requires_email:
                return await self.status(grant, None), None, 0
            row = await self.db.get(Enrollment, grant.digest)
            if row and row.browser_digest == digest(self.binding):
                if name:
                    row.name = name
                return await self.status(grant, row), None, 0
            return await self._bind_browser(grant, name, row)

    async def _bind_browser(
        self, grant: Grant, name: str | None, previous: Enrollment | None
    ) -> tuple[SetupStatus, str, int]:
        """Replace the old browser's authority while retaining any recipient restriction."""
        binding, key = issue_secret()
        pending = Enrollment(
            grant_digest=grant.digest,
            browser_digest=key,
            id=uuid4(),
            name=name or "",
            # Only a successfully delivered, mailbox-specific link supplies proof.
            email=grant.recipient,
            verified_at=now() if grant.recipient else None,
            bound_email=grant.recipient or (previous.bound_email if previous else None),
            existing_id=previous.existing_id if previous else None,
        )
        if previous:
            await self.db.delete(previous)
            await self.db.flush()
        self.db.add(pending)
        return (
            await self.status(grant, pending),
            binding,
            int((grant.expires_at - now()).total_seconds()),
        )

    async def set_name(self, identifier: UUID, name: str, workspace_name: str | None) -> None:
        """Collect a name only for a new account after verifying the mailbox."""
        async with transaction(self.db):
            grant, row = await self.lock(identifier)
            if (
                not (grant.recipient or grant.first_run)
                or row.existing_id
                or (grant.requires_email and not row.verified_at)
            ):
                raise AuthenticationFailed()
            if grant.first_run != (workspace_name is not None):
                raise AuthenticationFailed()
            row.workspace_name = workspace_name
            row.name = name

    async def resume(self) -> SetupStatus | None:
        """An absent, expired or superseded cookie has no authority."""
        if not self.binding:
            return None
        try:
            async with transaction(self.db):
                grant, row = await self.lock(None)
                return await self.status(grant, row)
        except AuthenticationFailed, IdentityConflict:
            return None

    async def send(self, identifier: UUID, address: str) -> None:
        """Reserve a single replacement challenge before calling the mail transport."""
        async with transaction(self.db):
            grant, _ = await self.lock(identifier)
            if not grant.requires_email:
                raise AuthenticationFailed()
            key = grant.digest.hex()
        await limit_attempts(self.db, "setup-email", key, limit=3)
        await limit_attempts(self.db, "email-recipient", address.casefold(), limit=5)
        async with transaction(self.db):
            _, row = await self.lock(identifier)
            if row.verified_at or (row.bound_email and row.bound_email != address):
                raise AuthenticationFailed()
            code = _new_code(row)
            row.email = address
            reserved = _proof(identifier, address, code)
            row.proof_digest = reserved
            row.challenge_expires_at = None
            row.attempts = 0
        expires = now() + timedelta(minutes=10)
        await mail.send_verification(address, code)
        # Activate only the latest successful delivery, without holding locks during SMTP.
        async with transaction(self.db):
            _, row = await self.lock(identifier)
            if row.proof_digest != reserved:
                raise AuthenticationFailed()
            row.challenge_expires_at = expires

    async def confirm(self, identifier: UUID, code: str) -> None:
        """Commit incorrect attempts even when verification fails."""
        async with transaction(self.db):
            _, row = await self.lock(identifier)
            if (
                not row.proof_digest
                or not row.email
                or not row.challenge_expires_at
                or row.challenge_expires_at <= now()
            ):
                raise AuthenticationFailed()
            if compare_digest(row.proof_digest, _proof(identifier, row.email, code)):
                row.verified_at = now()
                row.bound_email = row.email
                row.proof_digest = None
                row.challenge_expires_at = None
                if row.existing_id is None:
                    row.existing_id = await self.db.scalar(account_for_email(row.email))
                return
            row.attempts += 1
            exhausted = row.attempts >= 5
            if exhausted:
                row.proof_digest = None
        if exhausted:
            raise AuthenticationRateLimited()
        raise AuthenticationFailed()

    async def accept(self, identifier: UUID, token: str | None) -> None:
        """Require a matching signed-in account and an explicit membership action."""
        async with transaction(self.db):
            owner = await verify_session(self.db, token)
            grant, row = await self.lock(identifier)
            if grant.kind != "invite" or grant.workspace_id is None or grant.role is None:
                raise AuthenticationFailed()
            if (
                not row.verified_at
                or owner.id != row.existing_id
                or row.email != await verified_address(self.db, owner.id)
            ):
                raise AuthenticationFailed()
            memberships = await self.workspaces.visible(self.db, owner.id)
            if not any(item.id == grant.workspace_id for item in memberships):
                await self.workspaces.enroll(
                    self.db, owner.id, Invitation(grant.workspace_id, grant.role)
                )
            await self.db.delete(grant)


async def _new_account_status(grant: Grant, row: Enrollment, name: str, role: Role) -> SetupStatus:
    """Only the first-run wizard lets the owner name a new workspace."""
    needs_name = not row.name or (grant.first_run and not row.workspace_name)
    return SetupStatus(
        "name" if needs_name else "method",
        row.workspace_name or name,
        role,
        row.id,
        row.email,
        False if needs_name or not grant.requires_email else await available(),
        grant.workspace_id,
        first_owner=grant.first_run,
    )


def _proof(identifier: UUID, address: str, code: str) -> bytes:
    return hmac.digest(
        verification_key(), f"registration-email:{identifier}:{address}:{code}".encode(), "sha256"
    )


def _new_code(row: Enrollment) -> str:
    while True:
        code = f"{randbelow(100_000_000):08d}"
        if (
            not row.proof_digest
            or not row.email
            or not compare_digest(row.proof_digest, _proof(row.id, row.email, code))
        ):
            return code
