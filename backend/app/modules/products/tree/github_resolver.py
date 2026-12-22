"""Resolve one current credential, refreshing only after a durable reservation.

This service has no production reader binding. The caller supplies a fresh
workspace operation and an adapter backed by the private lifespan client.
"""

from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Literal

from app.modules.products.tree.entities import (
    GitHubCredentialMaterial,
    GitHubCredentialRefreshClaim,
)
from app.modules.products.tree.github_callback import OpenOperation
from app.modules.products.tree.github_credentials import CredentialReader
from app.modules.products.tree.github_refresh import RefreshAdapter, refresh
from app.modules.products.tree.github_refresh_claims import (
    RefreshAlreadyClaimed,
    RefreshScope,
    RefreshUnavailable,
    _current,
)
from app.modules.products.tree.github_secrets import GitHubSecretsUnavailable
from app.modules.workspaces.public import WorkspaceOperation
from pydantic import SecretStr

type ResolutionState = Literal[
    "available", "pending", "reauthorize", "rate_limited", "unavailable", "stale", "refresh"
]


@dataclass(frozen=True)
class Resolution:
    """Scoped outcome; the credential never appears in representations."""

    state: ResolutionState
    credential: SecretStr | None = field(default=None, repr=False)


async def _observe(op: WorkspaceOperation, scope: RefreshScope) -> Resolution:
    if not await _current(op, scope):
        return Resolution("stale")
    material = await op.db.get(GitHubCredentialMaterial, scope.reference, populate_existing=True)
    if material is None or material.generation != scope.generation:
        return Resolution("stale")
    credential = await CredentialReader(op, scope.product_id).read(
        scope.reference, scope.account_id, scope.authorization_revision
    )
    if credential is not None:
        return Resolution("available", credential)
    claim = await op.db.get(
        GitHubCredentialRefreshClaim, (scope.reference, scope.generation), populate_existing=True
    )
    if claim is not None:
        if claim.status == "rate_limited":
            return Resolution("rate_limited")
        if claim.status == "pending":
            return Resolution("pending")
        return Resolution("reauthorize")
    if material.expires_at > datetime.now(UTC):
        return Resolution("unavailable")
    if material.refresh_expires_at is None or material.refresh_expires_at <= datetime.now(UTC):
        return Resolution("reauthorize")
    return Resolution("refresh")


async def resolve(
    open_operation: OpenOperation, scope: RefreshScope, adapter: RefreshAdapter
) -> Resolution:
    """Recheck authorization after refresh and never retry a claimed generation."""
    try:
        async with open_operation() as op:
            observed = await _observe(op, scope)
        if observed.state != "refresh":
            return observed
        outcome = await refresh(open_operation, scope, adapter)
        if outcome == "rate_limited":
            return Resolution("rate_limited")
        if outcome in ("unknown", "rejected"):
            return Resolution("reauthorize")
        if outcome != "completed":
            return Resolution("stale")
        async with open_operation() as op:
            if not await _current(op, scope):
                return Resolution("stale")
            token = await CredentialReader(op, scope.product_id).read(
                scope.reference, scope.account_id, scope.authorization_revision
            )
            return Resolution("available", token) if token is not None else Resolution("stale")
    except RefreshAlreadyClaimed:
        return Resolution("pending")
    except RefreshUnavailable:
        return Resolution("stale")
    except GitHubSecretsUnavailable:
        return Resolution("unavailable")
