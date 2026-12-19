"""Finish a verified enrollment with exactly one complete sign-in method."""

from uuid import UUID

from app.modules.authn.attempts import limit_attempts
from app.modules.authn.config import BrowserIdentity
from app.modules.authn.contracts import EnrollmentIdentity
from app.modules.authn.entities import Enrollment, Grant, Passkey, PasswordMethod
from app.modules.authn.exceptions import (
    AuthenticationFailed,
    AuthenticationRateLimited,
    AuthenticationUnavailable,
)
from app.modules.authn.methods.password_setup import (
    AuthenticatorSetup,
    available,
    new_authenticator,
)
from app.modules.authn.methods.passwords import new_password, open_seed, totp_step
from app.modules.authn.methods.webauthn import Options, consume_ceremony, verified_passkey
from app.modules.authn.proofs.recovery_codes import IssuedCodes, stage_codes
from app.modules.authn.proofs.registration import enroll_for_grant, stage_registration
from app.modules.authn.proofs.setup import Setup
from app.modules.authn.secrets import CEREMONY_LIMIT, now
from app.modules.identity.public import EmailUnavailable, account_for_email, assign_address
from app.platform.database import transaction


async def _candidate(
    ctx: Setup, identifier: UUID, *, prompt: bool = False, passkey: bool = False
) -> tuple[Grant, Enrollment, str | None]:
    grant, row = await ctx.lock(identifier, prompt=prompt)
    if not row.name or (grant.first_run and not row.workspace_name):
        raise AuthenticationFailed()
    if passkey and grant.first_run and not grant.requires_email:
        return grant, row, None
    if row.verified_at is None or row.email is None:
        raise AuthenticationFailed()
    if row.existing_id or await ctx.db.scalar(account_for_email(row.email)):
        raise EmailUnavailable()
    return grant, row, row.email


async def _finish(
    ctx: Setup, grant: Grant, row: Enrollment, method: PasswordMethod | Passkey
) -> IssuedCodes:
    if grant.expires_at <= now():
        raise AuthenticationFailed()
    await enroll_for_grant(
        ctx.db, grant, EnrollmentIdentity(row.id, row.name, row.workspace_name), ctx.workspaces
    )
    if grant.requires_email:
        if row.verified_at is None or row.email is None:
            raise AuthenticationFailed()
        await assign_address(ctx.db, row.id, row.email, row.verified_at)
    elif not grant.first_run or not isinstance(method, Passkey):
        raise AuthenticationFailed()
    ctx.db.add(method)
    await ctx.db.delete(grant)
    return stage_codes(ctx.db, row.id)


async def passkey_options(ctx: Setup, identifier: UUID, config: BrowserIdentity) -> Options:
    """A cancelled prompt leaves the email proof usable."""
    async with transaction(ctx.db):
        grant, row, _ = await _candidate(ctx, identifier, prompt=True, passkey=True)
        return stage_registration(ctx.db, config, grant, row.id, row.name)


async def finish_passkey(
    ctx: Setup, identifier: UUID, config: BrowserIdentity, ceremony_id: UUID, credential: str
) -> IssuedCodes:
    """Prevent replays across browsers, grants and prospective identities."""
    ceremony = await consume_ceremony(ctx.db, ceremony_id, "register")
    async with transaction(ctx.db):
        grant, row, _ = await _candidate(ctx, identifier, passkey=True)
        if (
            ceremony.account_id != identifier
            or ceremony.grant_digest != grant.digest
            or ceremony.account_name != row.name
        ):
            raise AuthenticationFailed()
        key = await verified_passkey(ctx.db, config, ceremony, credential)
        return await _finish(ctx, grant, row, key)


async def authenticator(ctx: Setup, identifier: UUID) -> AuthenticatorSetup:
    """Only the initiating response contains the plaintext setup secret."""
    async with transaction(ctx.db):
        _, row, _ = await _candidate(ctx, identifier, prompt=True)
        if not await available():
            raise AuthenticationUnavailable()
        setup, row.encrypted_seed = new_authenticator(identifier)
        row.setup_id = setup.setup_id
        row.challenge_expires_at = now() + CEREMONY_LIMIT
        row.attempts = 0
        return setup


def _pending(row: Enrollment, version: UUID) -> bytes:
    if (
        row.setup_id != version
        or not row.encrypted_seed
        or not row.challenge_expires_at
        or row.challenge_expires_at <= now()
    ):
        raise AuthenticationFailed()
    return row.encrypted_seed


async def finish_password(
    ctx: Setup, identifier: UUID, version: UUID, password: str, code: str
) -> IssuedCodes:
    """Do the expensive hash outside locks, then recheck the complete authority."""
    async with transaction(ctx.db):
        _, row, email = await _candidate(ctx, identifier)
        if email is None:
            raise AuthenticationFailed()
        _pending(row, version)
    await limit_attempts(ctx.db, "password-setup", str(identifier), limit=10)
    stored = await new_password(password, email)
    async with transaction(ctx.db):
        grant, row, _ = await _candidate(ctx, identifier)
        encrypted = _pending(row, version)
        step = totp_step(open_seed(identifier, version, encrypted), code, now())
        if step is not None:
            method = PasswordMethod(
                account_id=identifier,
                version=version,
                password_hash=stored,
                encrypted_seed=encrypted,
                last_step=step,
            )
            return await _finish(ctx, grant, row, method)
        row.attempts += 1
        exhausted = row.attempts >= 5
        if exhausted:
            row.encrypted_seed = None
    if exhausted:
        raise AuthenticationRateLimited()
    raise AuthenticationFailed()
