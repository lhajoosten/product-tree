"""Durable refresh reservations; no provider or production binding is enabled."""

from dataclasses import dataclass, field
from datetime import UTC, datetime
from uuid import UUID, uuid4

from app.modules.products.public import lock_product
from app.modules.products.tree.entities import (
    GitHubCredentialMaterial,
    GitHubCredentialRefreshClaim,
)
from app.modules.products.tree.github_callback import OpenOperation
from app.modules.products.tree.github_connections import AuthorizationReader
from app.modules.products.tree.github_credentials import REFRESH, _expiry_bytes, _scope
from app.modules.products.tree.github_secrets import (
    GitHubSecretsUnavailable,
    ProtectionScope,
    configured_app,
    configured_key,
    unseal,
)
from app.modules.workspaces.public import WorkspaceOperation, lock_workspace
from app.platform.exceptions import ConflictException
from pydantic import SecretStr
from sqlalchemy import select


class RefreshUnavailable(ConflictException):
    """The current authorization or credential cannot be refreshed."""

    code = "github_refresh_unavailable"
    message = "GitHub authorization needs to be verified again."


class RefreshAlreadyClaimed(ConflictException):
    """An earlier reservation may have sent its refresh request."""

    code = "github_refresh_claimed"
    message = "GitHub refresh is pending or needs authorization again."


@dataclass(frozen=True)
class RefreshScope:
    """Expected immutable scope and revisions from an authorized read."""

    workspace_id: UUID
    product_id: UUID
    account_id: UUID
    reference: UUID
    authorization_revision: UUID
    connection_revision: UUID
    generation: UUID


@dataclass(frozen=True)
class RefreshClaim:
    """A committed reservation and its in-memory refresh credential."""

    scope: RefreshScope
    claim_id: UUID
    token: SecretStr = field(repr=False)


async def _current(op: WorkspaceOperation, scope: RefreshScope) -> bool:
    if (op.access.workspace_id, op.access.account_id) != (scope.workspace_id, scope.account_id):
        return False
    authorization = await AuthorizationReader(op, scope.product_id).current(
        scope.account_id, scope.workspace_id, scope.product_id
    )
    if authorization is None:
        return False
    app_id, _ = configured_app()
    return (
        authorization.app_id,
        authorization.credential_ref,
        authorization.revision,
        authorization.connection_revision,
    ) == (app_id, scope.reference, scope.authorization_revision, scope.connection_revision)


def _refresh_token(material: GitHubCredentialMaterial, scope: RefreshScope) -> SecretStr:
    if material.refresh_ciphertext is None or material.refresh_expires_at is None:
        raise GitHubSecretsUnavailable()
    protection = ProtectionScope(
        REFRESH,
        _scope(
            scope.reference,
            (scope.account_id, scope.workspace_id, scope.product_id),
            scope.authorization_revision,
            scope.generation,
        ),
        _expiry_bytes(material.expires_at, material.refresh_expires_at),
    )
    plaintext = unseal(configured_key(), material.key_id, protection, material.refresh_ciphertext)
    try:
        token = SecretStr(plaintext.decode("utf-8"))
    except UnicodeDecodeError:
        raise GitHubSecretsUnavailable() from None
    if not token.get_secret_value():
        raise GitHubSecretsUnavailable()
    return token


async def _reserve(op: WorkspaceOperation, scope: RefreshScope) -> RefreshClaim:
    await lock_workspace(op)
    if not await _current(op, scope):
        raise RefreshUnavailable()
    await lock_product(op, scope.product_id, read=False)
    if not await _current(op, scope):
        raise RefreshUnavailable()
    material = await op.db.scalar(
        select(GitHubCredentialMaterial)
        .where(GitHubCredentialMaterial.reference == scope.reference)
        .with_for_update()
    )
    if (
        material is None
        or material.generation != scope.generation
        or material.refresh_ciphertext is None
        or material.refresh_expires_at is None
        or material.refresh_expires_at <= datetime.now(UTC)
    ):
        raise RefreshUnavailable()
    existing = await op.db.get(GitHubCredentialRefreshClaim, (scope.reference, scope.generation))
    if existing is not None:
        raise RefreshAlreadyClaimed()
    token = _refresh_token(material, scope)
    claim_id = uuid4()
    op.db.add(
        GitHubCredentialRefreshClaim(
            reference=scope.reference,
            generation=scope.generation,
            claim_id=claim_id,
            created_at=datetime.now(UTC),
            status="pending",
        )
    )
    await op.db.flush()
    return RefreshClaim(scope, claim_id, token)


async def reserve(open_operation: OpenOperation, scope: RefreshScope) -> RefreshClaim:
    """Commit the reservation before releasing the token to any future caller.

    Reservations never expire or retry automatically: a worker crash can hide a
    consumed refresh token. The future provider adapter must revalidate before
    dispatch and compare the claim and revisions again before storing a result.
    """
    async with open_operation() as op:
        claim = await _reserve(op, scope)
    return claim


async def is_current(op: WorkspaceOperation, claim: RefreshClaim) -> bool:
    """Check a claim for display only; future dispatch requires its own fresh check."""
    scope = claim.scope
    if not await _current(op, scope):
        return False
    material = await op.db.get(GitHubCredentialMaterial, scope.reference, populate_existing=True)
    if (
        material is None
        or material.generation != scope.generation
        or material.refresh_expires_at is None
        or material.refresh_expires_at <= datetime.now(UTC)
    ):
        return False
    row = await op.db.get(GitHubCredentialRefreshClaim, (scope.reference, scope.generation))
    if row is None or row.claim_id != claim.claim_id:
        return False
    try:
        return _refresh_token(material, scope) == claim.token
    except GitHubSecretsUnavailable:
        return False
