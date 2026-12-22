"""Current credential resolution and refresh on shared PostgreSQL."""

import asyncio
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from unittest.mock import patch
from uuid import uuid4

import httpx
import pytest
from app.modules.products.tree.entities import GitHubCredentialMaterial
from app.modules.products.tree.github_connections import connect, revoke
from app.modules.products.tree.github_credentials import ACCESS, REFRESH, _expiry_bytes, _scope
from app.modules.products.tree.github_refresh import RefreshAdapter
from app.modules.products.tree.github_refresh_claims import RefreshScope
from app.modules.products.tree.github_resolver import resolve
from app.modules.products.tree.github_secrets import ProtectionScope, configured_key, seal
from app.platform.config import settings
from app.platform.database import transaction
from pydantic import SecretStr

from .browser import ORIGIN, _clear_identity, _client
from .database import database, engine
from .test_github_connections import Context, _setup
from .test_github_refresh_exchange import _opener, _seed, _success


async def _expire(
    scope: RefreshScope, *, expired_refresh: bool = False, corrupt: bool = False
) -> None:
    async with database.sessions() as db, transaction(db):
        row = await db.get(GitHubCredentialMaterial, scope.reference)
        assert row is not None
        row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        row.refresh_expires_at = datetime.now(UTC) + timedelta(
            seconds=-1 if expired_refresh else 3600
        )
        identifiers = _scope(
            scope.reference,
            (scope.account_id, scope.workspace_id, scope.product_id),
            scope.authorization_revision,
            scope.generation,
        )
        expiry = _expiry_bytes(row.expires_at, row.refresh_expires_at)
        row.access_ciphertext = seal(
            configured_key(), ProtectionScope(ACCESS, identifiers, expiry), b"old-access"
        )
        row.refresh_ciphertext = (
            b"corrupt"
            if corrupt
            else seal(
                configured_key(), ProtectionScope(REFRESH, identifiers, expiry), b"old-refresh"
            )
        )


async def _exercise(context: Context) -> None:
    await context.run(
        context.owner,
        "manage_members",
        lambda op: connect(op, context.product, context.selection()),
    )
    calls = 0

    def response(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return _success(request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(response)) as client:
        adapter = RefreshAdapter(client)
        scope = await _seed(context)
        valid = await resolve(_opener(context, context.owner), scope, adapter)
        assert valid.state == "available"
        assert valid.credential is not None
        assert valid.credential.get_secret_value() == "old-access"
        assert "old-access" not in repr(valid)
        assert (await resolve(_opener(context, context.viewer), scope, adapter)).state == "stale"
        assert (
            await resolve(
                _opener(context, context.owner), replace(scope, workspace_id=uuid4()), adapter
            )
        ).state == "stale"
        assert (
            await resolve(
                _opener(context, context.owner), replace(scope, generation=uuid4()), adapter
            )
        ).state == "stale"
        assert calls == 0
        await _expire(scope)
        refreshed = await resolve(_opener(context, context.owner), scope, adapter)
        assert refreshed.state == "available"
        assert refreshed.credential is not None
        assert refreshed.credential.get_secret_value() == "new-access"
        assert calls == 1
        assert (await resolve(_opener(context, context.owner), scope, adapter)).state == "stale"
        scope = await _seed(context)
        await _expire(scope, expired_refresh=True)
        assert (
            await resolve(_opener(context, context.owner), scope, adapter)
        ).state == "reauthorize"
        scope = await _seed(context)
        await _expire(scope, corrupt=True)
        assert (
            await resolve(_opener(context, context.owner), scope, adapter)
        ).state == "unavailable"
        assert calls == 1
        scope = await _seed(context)
        await context.run(
            context.owner,
            "edit_content",
            lambda op: revoke(op, context.product, scope.authorization_revision),
        )
        assert (await resolve(_opener(context, context.owner), scope, adapter)).state == "stale"
    scope = await _seed(context)
    await _expire(scope)
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda request: httpx.Response(429))
    ) as client:
        adapter = RefreshAdapter(client)
        assert (
            await resolve(_opener(context, context.owner), scope, adapter)
        ).state == "rate_limited"
        assert (
            await resolve(_opener(context, context.owner), scope, adapter)
        ).state == "rate_limited"
    scope = await _seed(context)
    await _expire(scope)

    async def revoked_during_exchange(request: httpx.Request) -> httpx.Response:
        await context.run(
            context.owner,
            "edit_content",
            lambda op: revoke(op, context.product, scope.authorization_revision),
        )
        return _success(request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(revoked_during_exchange)) as client:
        assert (
            await resolve(_opener(context, context.owner), scope, RefreshAdapter(client))
        ).state == "stale"

    scope = await _seed(context)
    await _expire(scope)

    def lost(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadError("sensitive")

    async with httpx.AsyncClient(transport=httpx.MockTransport(lost)) as client:
        adapter = RefreshAdapter(client)
        assert (
            await resolve(_opener(context, context.owner), scope, adapter)
        ).state == "reauthorize"
        assert (
            await resolve(_opener(context, context.owner), scope, adapter)
        ).state == "reauthorize"


@pytest.mark.integration
def test_scoped_refresh_resolver() -> None:
    """Never cross scope, retry a claim, or return a revoked credential."""

    async def run() -> None:
        await _clear_identity()
        try:
            async with _client() as owner, _client() as viewer:
                await _exercise(await _setup(owner, viewer))
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.multiple(
        settings,
        auth_origin=ORIGIN,
        github_app_id=11,
        github_client_id="test-client",
        github_client_secret=SecretStr("synthetic-client-secret"),
        github_credential_key_id="test-v1",
        github_credential_key=SecretStr("ab" * 32),
        authenticator_key=SecretStr("cd" * 32),
    ):
        asyncio.run(run())
