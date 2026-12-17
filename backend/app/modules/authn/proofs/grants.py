"""One-time grants and operator account lifecycle operations."""

from datetime import timedelta
from uuid import UUID

from app.modules.authn.config import configured_browser_identity
from app.modules.authn.contracts import GrantKind, Invitation, WorkspaceOperations
from app.modules.authn.entities import (
    BootstrapState,
    Enrollment,
    Grant,
    PasswordChallenge,
    PasswordReset,
    PendingAuthenticator,
    PendingEmail,
    RecoveryLink,
)
from app.modules.authn.exceptions import AuthenticationFailed, AuthenticationRateLimited
from app.modules.authn.repositories import AuthenticationWriter, active_account
from app.modules.authn.secrets import (
    BOOTSTRAP_LIMIT,
    INVITE_LIMIT,
    RECOVERY_LIMIT,
    digest,
    issue_secret,
    now,
)
from app.modules.authz.public import Role
from app.modules.identity.public import (
    IdentityConflict,
    has_accounts,
    lock_account,
    set_disabled_at,
    verified_address,
)
from app.platform.config import settings
from sqlalchemy import delete, or_, text
from sqlalchemy.ext.asyncio import AsyncSession

_BOOTSTRAP_LOCK = 693425182845
_MAX_CEREMONIES_PER_GRANT = 8


async def require_empty_installation(db: AsyncSession) -> None:
    """Serialize first-account issuance and redemption across application workers."""
    await db.execute(text(f"SELECT pg_advisory_xact_lock({_BOOTSTRAP_LOCK})"))
    if await initialized(db):
        raise IdentityConflict()


async def initialized(db: AsyncSession) -> bool:
    """An existing account also closes setup during a rolling upgrade."""
    state = await db.get(BootstrapState, True, populate_existing=True)
    return state is not None or bool(await has_accounts(db))


def installation_digest() -> bytes | None:
    """Only localhost development can proceed without a deployment secret."""
    secret = settings.installation_secret
    if secret is not None:
        return digest(secret.get_secret_value())
    browser = configured_browser_identity(settings)
    if settings.environment in ("development", "test") and browser and browser.rp_id == "localhost":
        return b""
    return None


def manual_bootstrap_allowed() -> bool:
    """Deployed installations must go through the installation secret gate."""
    return settings.environment in ("development", "test") and settings.installation_secret is None


def mail_enabled() -> bool:
    """Select the enrollment policy at issuance, independent of delivery success."""
    return settings.email_backend == "console" or settings.smtp_host is not None


def _grant(db: AsyncSession, kind: GrantKind, lifetime: timedelta, **scope: object) -> str:
    token, key = issue_secret()
    AuthenticationWriter(db).stage(
        Grant(
            requires_email=kind != "recovery" and mail_enabled(),
            digest=key,
            kind=kind,
            expires_at=now() + lifetime,
            **scope,
        )
    )
    return token


async def bootstrap(db: AsyncSession) -> str:
    """Replace any pending first-owner grant for an empty installation."""
    if not manual_bootstrap_allowed():
        raise IdentityConflict()
    await require_empty_installation(db)
    await db.execute(delete(Grant).where(Grant.kind == "bootstrap"))
    return _grant(db, "bootstrap", BOOTSTRAP_LIMIT)


def invite(db: AsyncSession, workspace_id: UUID, issuer_id: UUID, role: Role) -> str:
    """Issue a workspace-scoped invitation under the owner's grant."""
    if mail_enabled():
        raise IdentityConflict()
    return _grant(
        db,
        "invite",
        INVITE_LIMIT,
        workspace_id=workspace_id,
        issuer_id=issuer_id,
        role=role,
    )


async def issue_recovery(db: AsyncSession, account_id: UUID, notification_address: str) -> str:
    """Issue a replacement grant after independent operator or mailbox and code proof."""
    await active_account(db, account_id)
    verified = await verified_address(db, account_id)
    if verified and verified != notification_address:
        raise AuthenticationFailed()
    await db.execute(delete(Grant).where(Grant.account_id == account_id, Grant.kind == "recovery"))
    return _grant(
        db,
        "recovery",
        RECOVERY_LIMIT,
        account_id=account_id,
        notification_address=notification_address,
    )


async def _lock_scope(db: AsyncSession, grant: Grant, workspaces: WorkspaceOperations) -> None:
    """Lock the source of authority before reloading the grant."""
    if grant.kind == "bootstrap":
        await require_empty_installation(db)
        if grant.first_run:
            if grant.installation_digest != installation_digest():
                raise AuthenticationFailed()
        elif not manual_bootstrap_allowed():
            raise AuthenticationFailed()
    elif grant.kind == "recovery" and grant.account_id is not None:
        await active_account(db, grant.account_id)
    elif grant.kind == "invite":
        if grant.issuer_id is None or grant.workspace_id is None:
            raise AuthenticationFailed()
        await workspaces.check_inviter(db, grant.workspace_id, grant.issuer_id)


async def current_grant(
    db: AsyncSession, key: bytes, workspaces: WorkspaceOperations, *, start_ceremony: bool = False
) -> Grant:
    """Check grant scope and expiry under a consistent account-to-workspace lock order.

    Raises AuthenticationFailed if the grant is not found or has expired.
    Raises AuthenticationRateLimited if the grant has exceeded the maximum allowed ceremonies.
    The `key` parameter specifies the grant key.
    The `start_ceremony` parameter indicates whether to increment the ceremony attempt count.
    """
    writer = AuthenticationWriter(db)
    grant = await writer.grant(key)
    if grant is None:
        raise AuthenticationFailed()
    await _lock_scope(db, grant, workspaces)
    grant = await writer.lock_grant(key)
    if grant is None or now() >= grant.expires_at:
        raise AuthenticationFailed()
    if grant.invitation_id and grant.delivery != "sent":
        raise AuthenticationFailed()
    if start_ceremony:
        if grant.attempts >= _MAX_CEREMONIES_PER_GRANT:
            raise AuthenticationRateLimited()
        grant.attempts += 1
    return grant


async def _check_legacy_recipient(db: AsyncSession, grant: Grant, account_id: UUID) -> None:
    """Honor mail-required manual codes issued before addressed invitations."""
    email = await verified_address(db, account_id)
    pending = await db.get(Enrollment, grant.digest)
    if email is None:
        raise AuthenticationFailed()
    if pending and pending.bound_email and pending.bound_email != email:
        raise AuthenticationFailed()
    if pending and pending.existing_id and pending.existing_id != account_id:
        raise AuthenticationFailed()


async def consume_invitation(
    db: AsyncSession, token: str, workspaces: WorkspaceOperations, account_id: UUID
) -> Invitation:
    """Reserve and consume a valid invitation in the caller's membership transaction."""
    grant = await current_grant(db, digest(token), workspaces)
    if grant.kind != "invite" or grant.workspace_id is None or grant.role is None:
        raise AuthenticationFailed()
    if grant.invitation_id is not None:
        # Addressed links must pass through explicit setup confirmation.
        raise AuthenticationFailed()
    if grant.requires_email:
        await _check_legacy_recipient(db, grant, account_id)
    await AuthenticationWriter(db).discard(grant)
    return Invitation(grant.workspace_id, grant.role)


async def revoke_invitations(db: AsyncSession, workspace_id: UUID, issuer_id: UUID) -> None:
    """Invalidate outstanding grants when an issuer loses authority."""
    await db.execute(
        delete(Grant).where(Grant.workspace_id == workspace_id, Grant.issuer_id == issuer_id)
    )


async def deactivate(db: AsyncSession, account_id: UUID) -> None:
    """Disable the account without removing workspace ownership or work."""
    account = await active_account(db, account_id)
    await set_disabled_at(db, account.id, now())
    await db.execute(delete(PasswordReset).where(PasswordReset.account_id == account_id))
    await db.execute(delete(RecoveryLink).where(RecoveryLink.account_id == account_id))
    await db.execute(delete(PasswordChallenge).where(PasswordChallenge.account_id == account_id))
    await db.execute(
        delete(PendingAuthenticator).where(PendingAuthenticator.account_id == account_id)
    )
    await db.execute(delete(PendingEmail).where(PendingEmail.account_id == account_id))
    await AuthenticationWriter(db).revoke_sessions(account_id)
    await db.execute(
        delete(Grant).where(or_(Grant.account_id == account_id, Grant.issuer_id == account_id))
    )


async def restore(db: AsyncSession, account_id: UUID) -> None:
    """Restore a suspended account after the operator revalidates the owner."""
    account = await lock_account(db, account_id)
    if account is None or account.disabled_at is None:
        raise AuthenticationFailed()
    await set_disabled_at(db, account.id, None)
