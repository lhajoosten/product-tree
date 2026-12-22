"""Store verified GitHub credentials transactionally; no production binding."""

from dataclasses import dataclass, field
from datetime import UTC, datetime
from uuid import UUID, uuid4

from app.modules.products.tree.entities import (
    GitHubAuthorization,
    GitHubCredentialMaterial,
    GitHubCredentialRefreshClaim,
)
from app.modules.products.tree.github_connections import (
    AuthorizationChanged,
    AuthorizationReader,
    VerifiedUserAuthorization,
    authorize,
)
from app.modules.products.tree.github_secrets import (
    GitHubSecretsUnavailable,
    ProtectionScope,
    configured_app,
    configured_key,
    seal,
    unseal,
)
from app.modules.workspaces.public import WorkspaceOperation
from pydantic import SecretStr

ACCESS = b"github-user-access-v1"
REFRESH = b"github-user-refresh-v1"


@dataclass(frozen=True)
class VerifiedTokens:
    """Sensitive token material from a future trusted verifier, not request input."""

    access: SecretStr = field(repr=False)
    expires_at: datetime
    refresh: SecretStr | None = field(default=None, repr=False)
    refresh_expires_at: datetime | None = None


def _scope(
    reference: UUID, actor_scope: tuple[UUID, UUID, UUID], revision: UUID, generation: UUID
) -> tuple[UUID, ...]:
    return reference, *actor_scope, revision, generation


def _expiry_bytes(expires_at: datetime, refresh_expires_at: datetime | None) -> bytes:
    access = expires_at.astimezone(UTC).isoformat(timespec="microseconds").encode("ascii")
    if refresh_expires_at is None:
        return access + b"\0"
    return (
        access
        + b"\0"
        + refresh_expires_at.astimezone(UTC).isoformat(timespec="microseconds").encode("ascii")
    )


def _validate(tokens: VerifiedTokens) -> None:
    now = datetime.now(UTC)
    if (
        tokens.expires_at.utcoffset() is None
        or tokens.expires_at <= now
        or not tokens.access.get_secret_value()
    ):
        raise GitHubSecretsUnavailable()
    if tokens.refresh is None:
        if tokens.refresh_expires_at is not None:
            raise GitHubSecretsUnavailable()
        return
    if not tokens.refresh.get_secret_value() or tokens.refresh_expires_at is None:
        raise GitHubSecretsUnavailable()
    if tokens.refresh_expires_at.utcoffset() is None or tokens.refresh_expires_at <= now:
        raise GitHubSecretsUnavailable()


async def store_verified(
    op: WorkspaceOperation,
    product_id: UUID,
    verified: VerifiedUserAuthorization,
    tokens: VerifiedTokens,
) -> None:
    """Authorize and persist ciphertext together in the caller's transaction."""
    _validate(tokens)
    app_id, _ = configured_app()
    if verified.app_id != app_id:
        raise GitHubSecretsUnavailable()
    key = configured_key()
    await authorize(op, product_id, verified)
    await op.db.flush()
    row = await op.db.get(
        GitHubAuthorization, (op.access.workspace_id, product_id, op.access.account_id)
    )
    if row is None or row.credential_ref != verified.credential_ref or not row.active:
        raise AuthorizationChanged()
    if await op.db.get(GitHubCredentialMaterial, verified.credential_ref) is not None:
        raise AuthorizationChanged()
    generation = uuid4()
    scope = _scope(
        verified.credential_ref,
        (op.access.account_id, op.access.workspace_id, product_id),
        row.revision,
        generation,
    )
    expiry = _expiry_bytes(tokens.expires_at, tokens.refresh_expires_at)
    access = seal(
        key, ProtectionScope(ACCESS, scope, expiry), tokens.access.get_secret_value().encode()
    )
    refresh = None
    if tokens.refresh is not None:
        refresh = seal(
            key, ProtectionScope(REFRESH, scope, expiry), tokens.refresh.get_secret_value().encode()
        )
    op.db.add(
        GitHubCredentialMaterial(
            reference=verified.credential_ref,
            generation=generation,
            key_id=key.identifier,
            access_ciphertext=access,
            refresh_ciphertext=refresh,
            expires_at=tokens.expires_at,
            refresh_expires_at=tokens.refresh_expires_at,
        )
    )


async def _readable_generation(op: WorkspaceOperation, reference: UUID, generation: UUID) -> bool:
    material = await op.db.get(GitHubCredentialMaterial, reference, populate_existing=True)
    if (
        material is None
        or material.generation != generation
        or material.expires_at <= datetime.now(UTC)
    ):
        return False
    claim = await op.db.get(
        GitHubCredentialRefreshClaim, (reference, generation), populate_existing=True
    )
    return claim is None or claim.status == "rate_limited"


class CredentialReader:
    """Resolve only a current, scoped, unexpired individual authorization."""

    def __init__(self, op: WorkspaceOperation, product_id: UUID) -> None:
        """Bind this resolver to the already authorized operation."""
        self._op = op
        self._product_id = product_id

    async def read(self, reference: UUID, account_id: UUID, revision: UUID) -> SecretStr | None:
        """Recheck membership and connection revisions before returning plaintext."""
        op = self._op
        authorization = await AuthorizationReader(op, self._product_id).current(
            account_id, op.access.workspace_id, self._product_id
        )
        if authorization is None or (authorization.credential_ref, authorization.revision) != (
            reference,
            revision,
        ):
            return None
        app_id, _ = configured_app()
        if authorization.app_id != app_id:
            return None
        material = await op.db.get(GitHubCredentialMaterial, reference)
        if material is None or material.expires_at <= datetime.now(UTC):
            return None
        generation = material.generation
        if not await _readable_generation(op, reference, generation):
            return None
        scope = _scope(
            reference,
            (account_id, op.access.workspace_id, self._product_id),
            revision,
            generation,
        )
        expiry = _expiry_bytes(material.expires_at, material.refresh_expires_at)
        plaintext = unseal(
            configured_key(),
            material.key_id,
            ProtectionScope(ACCESS, scope, expiry),
            material.access_ciphertext,
        )
        if (
            await AuthorizationReader(op, self._product_id).current(
                account_id, op.access.workspace_id, self._product_id
            )
            != authorization
        ):
            return None
        if not await _readable_generation(op, reference, generation):
            return None
        try:
            return SecretStr(plaintext.decode("utf-8"))
        except UnicodeDecodeError:
            raise GitHubSecretsUnavailable() from None
