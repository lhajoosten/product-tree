"""OAuth refresh orchestration against PostgreSQL and mock HTTP only."""

import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from unittest.mock import patch
from uuid import uuid4

import httpx
import pytest
from app.modules.authn.repositories import create_session
from app.modules.products.tree.entities import (
    GitHubAuthorization,
    GitHubConnection,
    GitHubCredentialMaterial,
    GitHubCredentialRefreshClaim,
)
from app.modules.products.tree.github_callback import OpenOperation
from app.modules.products.tree.github_connections import connect, revoke
from app.modules.products.tree.github_credentials import (
    CredentialReader,
    VerifiedTokens,
    store_verified,
)
from app.modules.products.tree.github_refresh import ExchangeResult, RefreshAdapter, refresh
from app.modules.products.tree.github_refresh_claims import RefreshAlreadyClaimed, RefreshScope
from app.modules.workspaces.access import workspace_operation
from app.modules.workspaces.public import WorkspaceOperation
from app.platform.config import settings
from app.platform.database import transaction
from pydantic import SecretStr
from sqlalchemy import update

from .browser import COOKIE, ORIGIN, _clear_identity, _client
from .database import database, engine
from .test_github_connections import Context, _setup


def _opener(context: Context, client: httpx.AsyncClient, token: str | None = None) -> OpenOperation:
    @asynccontextmanager
    async def open_operation() -> AsyncGenerator[WorkspaceOperation]:
        async with (
            database.sessions() as db,
            workspace_operation(
                db, token or client.cookies.get(COOKIE), context.workspace, "read_content"
            ) as access,
        ):
            yield WorkspaceOperation(db, access)

    return open_operation


async def _seed(context: Context) -> RefreshScope:
    async with database.sessions() as db:
        connection = await db.get(GitHubConnection, (context.workspace, context.product))
        assert connection is not None
        revision = connection.revision
        old = await db.get(
            GitHubAuthorization, (context.workspace, context.product, context.account)
        )
        expected = old.revision if old is not None else None
    reference = uuid4()
    expiry = datetime.now(UTC) + timedelta(hours=1)
    await context.run(
        context.owner,
        "edit_content",
        lambda op: store_verified(
            op,
            context.product,
            context.proof(context.account, revision, reference, expected),
            VerifiedTokens(
                SecretStr("old-access"),
                expiry,
                SecretStr("old-refresh"),
                expiry + timedelta(days=1),
            ),
        ),
    )
    async with database.sessions() as db:
        auth = await db.get(
            GitHubAuthorization, (context.workspace, context.product, context.account)
        )
        material = await db.get(GitHubCredentialMaterial, reference)
        assert auth is not None
        assert material is not None
        return RefreshScope(
            context.workspace,
            context.product,
            context.account,
            reference,
            auth.revision,
            revision,
            material.generation,
        )


def _success(request: httpx.Request) -> httpx.Response:
    assert request.url == "https://github.com/login/oauth/access_token"
    assert b"grant_type=refresh_token" in request.content
    return httpx.Response(
        200,
        json={
            "access_token": "new-access",
            "token_type": "bearer",
            "expires_in": 3600,
            "refresh_token": "new-refresh",
            "refresh_token_expires_in": 7200,
        },
    )


async def _read(context: Context, scope: RefreshScope) -> SecretStr | None:
    return await context.run(
        context.owner,
        "read_content",
        lambda op: CredentialReader(op, context.product).read(
            scope.reference, context.account, scope.authorization_revision
        ),
    )


async def _state(
    scope: RefreshScope,
) -> tuple[GitHubCredentialMaterial, GitHubCredentialRefreshClaim]:
    async with database.sessions() as db:
        material = await db.get(GitHubCredentialMaterial, scope.reference)
        claim = await db.get(GitHubCredentialRefreshClaim, (scope.reference, scope.generation))
        assert material is not None
        assert claim is not None
        return material, claim


async def _exercise(context: Context) -> None:
    await context.run(
        context.owner,
        "manage_members",
        lambda op: connect(op, context.product, context.selection()),
    )
    await _race(context)
    await _errors(context)
    await _lost(context)
    await _storage_failure(context)
    await _commit_failure(context)
    await _generation_change(context)
    await _revoked(context)


async def _race(context: Context) -> None:
    scope = await _seed(context)
    calls = 0

    async def respond(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        await asyncio.sleep(0.05)
        return _success(request)

    async with database.sessions() as db:
        second = create_session(db, context.account, "Other worker")
        await db.commit()
    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        adapter = RefreshAdapter(client)
        results = await asyncio.gather(
            refresh(_opener(context, context.owner), scope, adapter),
            refresh(_opener(context, context.owner, second), scope, adapter),
            return_exceptions=True,
        )
    assert calls == 1
    assert results.count("completed") == 1
    assert sum(isinstance(item, RefreshAlreadyClaimed) for item in results) == 1
    material, claim = await _state(scope)
    assert material.generation != scope.generation
    assert claim.status == "completed"
    assert b"new-access" not in material.access_ciphertext
    assert material.refresh_ciphertext is not None
    assert b"new-refresh" not in material.refresh_ciphertext
    actual = await _read(context, scope)
    assert actual is not None
    assert actual.get_secret_value() == "new-access"


async def _errors(context: Context) -> None:
    scope = await _seed(context)
    async with httpx.AsyncClient(transport=httpx.MockTransport(_success)) as client:
        with patch.object(RefreshAdapter, "exchange", return_value=ExchangeResult("completed")):
            assert (
                await refresh(_opener(context, context.owner), scope, RefreshAdapter(client))
                == "unknown"
            )
    _, claim = await _state(scope)
    assert claim.status == "unknown"
    assert await _read(context, scope) is None

    for response, expected in (
        (httpx.Response(429), "rate_limited"),
        (
            httpx.Response(400, json={"error": "invalid_grant", "error_description": "sensitive"}),
            "rejected",
        ),
        (httpx.Response(200, json={"access_token": "incomplete-sensitive"}), "unknown"),
    ):
        scope = await _seed(context)
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(lambda request, result=response: result)
        ) as client:
            assert (
                await refresh(_opener(context, context.owner), scope, RefreshAdapter(client))
                == expected
            )
        material, claim = await _state(scope)
        assert material.generation == scope.generation
        assert claim.status == expected
        actual = await _read(context, scope)
        if expected == "rate_limited":
            assert actual is not None
            assert actual.get_secret_value() == "old-access"
        else:
            assert actual is None
        async with httpx.AsyncClient(transport=httpx.MockTransport(_success)) as client:
            with pytest.raises(RefreshAlreadyClaimed):
                await refresh(_opener(context, context.owner), scope, RefreshAdapter(client))


async def _lost(context: Context) -> None:
    scope = await _seed(context)

    def lost(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadError("synthetic provider secret")

    async with httpx.AsyncClient(transport=httpx.MockTransport(lost)) as client:
        assert (
            await refresh(_opener(context, context.owner), scope, RefreshAdapter(client))
            == "unknown"
        )
    material, claim = await _state(scope)
    assert material.generation == scope.generation
    assert claim.status == "unknown"
    assert await _read(context, scope) is None


async def _storage_failure(context: Context) -> None:
    scope = await _seed(context)
    async with httpx.AsyncClient(transport=httpx.MockTransport(_success)) as client:
        with patch(
            "app.modules.products.tree.github_refresh.seal", side_effect=RuntimeError("sensitive")
        ):
            assert (
                await refresh(_opener(context, context.owner), scope, RefreshAdapter(client))
                == "unknown"
            )
    material, claim = await _state(scope)
    assert material.generation == scope.generation
    assert claim.status == "unknown"
    assert await _read(context, scope) is None


async def _commit_failure(context: Context) -> None:
    scope = await _seed(context)
    async with database.sessions() as db:
        before = await db.get(GitHubCredentialMaterial, scope.reference)
        assert before is not None
        original_pair = before.access_ciphertext, before.refresh_ciphertext
    attempt = 0
    normal = _opener(context, context.owner)

    @asynccontextmanager
    async def fail_commit() -> AsyncGenerator[WorkspaceOperation]:
        nonlocal attempt
        attempt += 1
        number = attempt
        async with normal() as op:
            yield op
            if number == 3:
                raise RuntimeError("simulated commit failure")

    async with httpx.AsyncClient(transport=httpx.MockTransport(_success)) as client:
        assert await refresh(fail_commit, scope, RefreshAdapter(client)) == "unknown"
    material, claim = await _state(scope)
    assert material.generation == scope.generation
    assert (material.access_ciphertext, material.refresh_ciphertext) == original_pair
    assert claim.status == "unknown"
    assert await _read(context, scope) is None


async def _generation_change(context: Context) -> None:
    scope = await _seed(context)
    replacement_generation = uuid4()

    async def moved_generation(request: httpx.Request) -> httpx.Response:
        async with database.sessions() as db, transaction(db):
            await db.execute(
                update(GitHubCredentialMaterial)
                .where(GitHubCredentialMaterial.reference == scope.reference)
                .values(generation=replacement_generation)
            )
        return _success(request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(moved_generation)) as client:
        assert (
            await refresh(_opener(context, context.owner), scope, RefreshAdapter(client)) == "stale"
        )
    material, claim = await _state(scope)
    assert material.generation == replacement_generation
    assert claim.status == "pending"


async def _revoked(context: Context) -> None:
    scope = await _seed(context)

    async def revoked(request: httpx.Request) -> httpx.Response:
        await context.run(
            context.owner,
            "edit_content",
            lambda op: revoke(op, context.product, scope.authorization_revision),
        )
        return _success(request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(revoked)) as client:
        assert (
            await refresh(_opener(context, context.owner), scope, RefreshAdapter(client)) == "stale"
        )
    material, claim = await _state(scope)
    assert material.generation == scope.generation
    assert claim.status == "pending"
    assert await _read(context, scope) is None


@pytest.mark.integration
def test_refresh_exchange_and_completion(caplog: pytest.LogCaptureFixture) -> None:
    """No response ambiguity can cause a retry or revive a revoked grant."""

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
    for secret in (
        "old-access",
        "old-refresh",
        "new-access",
        "new-refresh",
        "synthetic-client-secret",
        "sensitive",
    ):
        assert secret not in caplog.text
