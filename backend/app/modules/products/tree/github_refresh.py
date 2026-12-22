"""Unwired refresh exchange and completion with an injected HTTP client.

GitHub contract: https://docs.github.com/en/apps/creating-github-apps/
    authenticating-with-a-github-app/refreshing-user-access-tokens
"""

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import uuid4

import httpx
from app.modules.products.public import lock_product
from app.modules.products.tree.entities import (
    GitHubCredentialMaterial,
    GitHubCredentialRefreshClaim,
)
from app.modules.products.tree.github_callback import OpenOperation
from app.modules.products.tree.github_credentials import ACCESS, REFRESH, _expiry_bytes, _scope
from app.modules.products.tree.github_oauth import TOKEN_URL, Tokens, _Token
from app.modules.products.tree.github_read import MAX_RESPONSE_BYTES, TIMEOUT_SECONDS
from app.modules.products.tree.github_refresh_claims import (
    RefreshClaim,
    RefreshScope,
    _current,
    is_current,
    reserve,
)
from app.modules.products.tree.github_secrets import (
    ProtectionScope,
    configured_app,
    configured_key,
    seal,
)
from app.modules.workspaces.public import WorkspaceOperation, lock_workspace
from app.platform.config import settings
from pydantic import BaseModel, ConfigDict, SecretStr, ValidationError
from sqlalchemy import select

type Outcome = Literal["completed", "unknown", "rate_limited", "rejected", "stale"]


@dataclass(frozen=True)
class ExchangeResult:
    """Only the classification crosses the adapter boundary on failure."""

    outcome: Outcome
    tokens: Tokens | None = field(default=None, repr=False)


class RefreshAdapter:
    """Make one bounded refresh request through an explicitly supplied client."""

    def __init__(self, client: httpx.AsyncClient) -> None:
        """Borrow a private client configured by the caller."""
        self._client = client

    async def exchange(self, token: SecretStr) -> ExchangeResult:
        """A lost or malformed response is unknown and must never trigger a retry."""
        _, client_id = configured_app()
        secret = settings.github_client_secret
        if secret is None:
            return ExchangeResult("stale")
        try:
            async with self._client.stream(
                "POST",
                TOKEN_URL,
                headers={"Accept": "application/json"},
                data={
                    "client_id": client_id,
                    "client_secret": secret.get_secret_value(),
                    "grant_type": "refresh_token",
                    "refresh_token": token.get_secret_value(),
                },
                timeout=TIMEOUT_SECONDS,
                follow_redirects=False,
            ) as response:
                if _rate_limited(response):
                    return ExchangeResult("rate_limited")
                if response.status_code not in (200, 400):
                    return ExchangeResult("unknown")
                status_code = response.status_code
                body = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(body) + len(chunk) > MAX_RESPONSE_BYTES:
                        return ExchangeResult("unknown")
                    body.extend(chunk)
        except httpx.HTTPError:
            return ExchangeResult("unknown")
        return _parse_response(bytes(body), status_code == 200)


def _rate_limited(response: httpx.Response) -> bool:
    if response.status_code == 429:
        return True
    return response.status_code == 403 and (
        response.headers.get("x-ratelimit-remaining") == "0" or "retry-after" in response.headers
    )


class _OAuthError(BaseModel):
    model_config = ConfigDict(strict=True, extra="ignore", hide_input_in_errors=True)
    error: str


def _parse_response(body: bytes, success: bool) -> ExchangeResult:
    try:
        if not success:
            raise ValueError
        response = _Token.model_validate_json(body)
    except ValidationError, ValueError:
        try:
            error = _OAuthError.model_validate_json(body)
        except ValidationError:
            return ExchangeResult("unknown")
        if error.error in {"bad_refresh_token", "invalid_grant"}:
            return ExchangeResult("rejected")
        return ExchangeResult("unknown")
    if (
        not response.access_token.get_secret_value()
        or not response.refresh_token.get_secret_value()
    ):
        return ExchangeResult("unknown")
    now = datetime.now(UTC)
    return ExchangeResult(
        "completed",
        Tokens(
            response.access_token,
            response.refresh_token,
            now + timedelta(seconds=response.expires_in),
            now + timedelta(seconds=response.refresh_token_expires_in),
        ),
    )


async def _locked_claim(
    op: WorkspaceOperation, claim: RefreshClaim
) -> tuple[GitHubCredentialMaterial, GitHubCredentialRefreshClaim] | None:
    scope = claim.scope
    await lock_workspace(op)
    if not await _current(op, scope):
        return None
    await lock_product(op, scope.product_id, read=False)
    material = await op.db.scalar(
        select(GitHubCredentialMaterial)
        .where(GitHubCredentialMaterial.reference == scope.reference)
        .with_for_update()
    )
    row = await op.db.get(GitHubCredentialRefreshClaim, (scope.reference, scope.generation))
    if material is None or material.generation != scope.generation or row is None:
        return None
    if row.claim_id != claim.claim_id or row.status != "pending":
        return None
    if not await is_current(op, claim):
        return None
    return material, row


async def _finish(op: WorkspaceOperation, claim: RefreshClaim, result: ExchangeResult) -> Outcome:
    locked = await _locked_claim(op, claim)
    if locked is None:
        return "stale"
    material, row = locked
    if result.outcome != "completed":
        row.status = result.outcome if result.outcome != "stale" else "unknown"
        return result.outcome
    tokens = result.tokens
    if tokens is None:
        row.status = "unknown"
        return "unknown"
    now = datetime.now(UTC)
    if tokens.expires_at <= now or tokens.refresh_expires_at <= now:
        row.status = "unknown"
        return "unknown"
    generation = uuid4()
    identifiers = _scope(
        claim.scope.reference,
        (claim.scope.account_id, claim.scope.workspace_id, claim.scope.product_id),
        claim.scope.authorization_revision,
        generation,
    )
    expiry = _expiry_bytes(tokens.expires_at, tokens.refresh_expires_at)
    key = configured_key()
    access = seal(
        key, ProtectionScope(ACCESS, identifiers, expiry), tokens.access.get_secret_value().encode()
    )
    refresh = seal(
        key,
        ProtectionScope(REFRESH, identifiers, expiry),
        tokens.refresh.get_secret_value().encode(),
    )
    material.generation = generation
    material.key_id = key.identifier
    material.access_ciphertext = access
    material.refresh_ciphertext = refresh
    material.expires_at = tokens.expires_at
    material.refresh_expires_at = tokens.refresh_expires_at
    row.status = "completed"
    return "completed"


async def refresh(
    open_operation: OpenOperation, scope: RefreshScope, adapter: RefreshAdapter
) -> Outcome:
    """Reserve, recheck, exchange outside locks, then compare and commit once."""
    claim = await reserve(open_operation, scope)
    async with open_operation() as op:
        current = await is_current(op, claim)
    if not current:
        return "stale"
    try:
        result = await adapter.exchange(claim.token)
        async with open_operation() as op:
            outcome = await _finish(op, claim, result)
        return outcome
    except Exception:
        # The provider may have consumed the token even if local commit failed.
        # A failed status write leaves the durable pending claim non-retryable.
        try:
            async with open_operation() as op:
                await _finish(op, claim, ExchangeResult("unknown"))
        except Exception:
            pass
        return "unknown"
