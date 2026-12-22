"""OAuth callback and pending storage against real transactions and mock HTTP."""

import asyncio
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from unittest.mock import patch

import httpx
import pytest
from app.modules.authn.repositories import create_session
from app.modules.products.tree.entities import GitHubConsent, GitHubPendingConsent
from app.modules.products.tree.github_callback import CallbackInput, complete
from app.modules.products.tree.github_connections import connect
from app.modules.products.tree.github_consent import ConsentChanged, start
from app.modules.products.tree.github_oauth import GitHubOAuth
from app.modules.products.tree.github_pending import PendingResult, claim, discard
from app.modules.products.tree.github_secrets import GitHubSecretsUnavailable
from app.modules.workspaces.access import workspace_operation
from app.modules.workspaces.public import WorkspaceOperation
from app.platform.config import settings
from app.platform.database import transaction
from pydantic import SecretStr
from sqlalchemy import update

from .browser import COOKIE, ORIGIN, _clear_identity, _client
from .database import database, engine
from .test_github_connections import Context, _setup


async def _exercise(context: Context) -> None:
    token = SecretStr(context.owner.cookies.get(COOKIE) or "")
    issued = await context.run(
        context.owner,
        "edit_content",
        lambda op: start(op, context.product, token, "select_repository", (None, None)),
    )
    request = CallbackInput(context.product, token, issued.state, SecretStr("synthetic-code"))
    calls: list[str] = []

    @asynccontextmanager
    async def open_operation():
        async with (
            database.sessions() as db,
            workspace_operation(
                db, token.get_secret_value(), context.workspace, "edit_content"
            ) as access,
        ):
            yield WorkspaceOperation(db, access)

    async def respond(req: httpx.Request) -> httpx.Response:
        calls.append(req.url.path)
        if req.url.path.endswith("access_token"):
            async with database.sessions() as db:
                digest = sha256(issued.state.get_secret_value().encode()).digest()
                assert await db.get(GitHubConsent, digest) is None
            assert (
                b"redirect_uri=https%3A%2F%2Fproduct-tree.example.test%2Fapi%2Fgithub%2Foauth%2Fcallback"
                in req.content
            )
            return httpx.Response(
                200,
                json={
                    "access_token": "synthetic-access",
                    "token_type": "bearer",
                    "expires_in": 3600,
                    "refresh_token": "synthetic-refresh",
                    "refresh_token_expires_in": 7200,
                },
            )
        if req.url.path == "/user":
            return httpx.Response(200, json={"id": 23, "login": "person"})
        if req.url.path == "/user/installations":
            return httpx.Response(
                200,
                json={
                    "total_count": 1,
                    "installations": [{"id": 17, "app_id": 11, "suspended_at": None}],
                },
            )
        return httpx.Response(
            200,
            json={
                "total_count": 1,
                "repositories": [
                    {
                        "id": 31,
                        "name": "widget",
                        "owner": {"login": "acme"},
                        "permissions": {"pull": True},
                    }
                ],
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        pending_id = await complete(open_operation, GitHubOAuth(client), request)
        with pytest.raises(ConsentChanged):
            await complete(open_operation, GitHubOAuth(client), request)
    assert len(calls) == 4
    async with database.sessions() as db:
        row = await db.get(GitHubPendingConsent, pending_id)
        assert row is not None
        assert b"synthetic-access" not in row.ciphertext
        second = create_session(db, context.account, "second browser")
        await db.commit()
    with pytest.raises(ConsentChanged):
        await context.run(
            context.owner,
            "edit_content",
            lambda op: claim(op, context.product, SecretStr(second), pending_id),
        )
    with pytest.raises(ConsentChanged):
        await context.run(
            context.viewer,
            "read_content",
            lambda op: claim(
                op, context.product, SecretStr(context.viewer.cookies.get(COOKIE) or ""), pending_id
            ),
        )
    result = await context.run(
        context.owner, "edit_content", lambda op: claim(op, context.product, token, pending_id)
    )
    assert result.tokens.access.get_secret_value() == "synthetic-access"
    assert result.discovery.candidates[0].repository_id == 31
    with pytest.raises(ConsentChanged):
        await context.run(
            context.owner, "edit_content", lambda op: claim(op, context.product, token, pending_id)
        )

    fresh = await context.run(
        context.owner,
        "edit_content",
        lambda op: start(op, context.product, token, "select_repository", (None, None)),
    )
    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        protected = await complete(
            open_operation,
            GitHubOAuth(client),
            CallbackInput(context.product, token, fresh.state, SecretStr("third-code")),
        )
    async with database.sessions() as db:
        row = await db.get(GitHubPendingConsent, protected)
        assert row is not None
        original = row.ciphertext
    async with database.sessions() as db, transaction(db):
        await db.execute(
            update(GitHubPendingConsent)
            .where(GitHubPendingConsent.id == protected)
            .values(ciphertext=original[:-1] + bytes([original[-1] ^ 1]))
        )
    with pytest.raises(GitHubSecretsUnavailable):
        await context.run(
            context.owner, "edit_content", lambda op: claim(op, context.product, token, protected)
        )
    async with database.sessions() as db, transaction(db):
        await db.execute(
            update(GitHubPendingConsent)
            .where(GitHubPendingConsent.id == protected)
            .values(ciphertext=original)
        )
    outcomes = await asyncio.gather(
        context.run(
            context.owner, "edit_content", lambda op: claim(op, context.product, token, protected)
        ),
        context.run(
            context.owner, "edit_content", lambda op: claim(op, context.product, token, protected)
        ),
        return_exceptions=True,
    )
    assert sum(isinstance(outcome, PendingResult) for outcome in outcomes) == 1
    assert sum(isinstance(outcome, ConsentChanged) for outcome in outcomes) == 1

    stale = await context.run(
        context.owner,
        "edit_content",
        lambda op: start(op, context.product, token, "select_repository", (None, None)),
    )
    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        # The mock verifies consumption of the first state, which remains absent.
        pending_stale = await complete(
            open_operation,
            GitHubOAuth(client),
            CallbackInput(context.product, token, stale.state, SecretStr("second-code")),
        )
    racing = await context.run(
        context.owner,
        "edit_content",
        lambda op: start(op, context.product, token, "select_repository", (None, None)),
    )

    async def change_during_discovery(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/user":
            await context.run(
                context.owner,
                "manage_members",
                lambda op: connect(op, context.product, context.selection()),
            )
        return await respond(req)

    async with httpx.AsyncClient(transport=httpx.MockTransport(change_during_discovery)) as client:
        with pytest.raises(ConsentChanged):
            await complete(
                open_operation,
                GitHubOAuth(client),
                CallbackInput(context.product, token, racing.state, SecretStr("race-code")),
            )
    with pytest.raises(ConsentChanged):
        await context.run(
            context.owner,
            "edit_content",
            lambda op: claim(op, context.product, token, pending_stale),
        )
    async with database.sessions() as db, transaction(db):
        await db.execute(
            update(GitHubPendingConsent)
            .where(GitHubPendingConsent.id == pending_stale)
            .values(expires_at=datetime.now(UTC) - timedelta(seconds=1))
        )
    with pytest.raises(ConsentChanged):
        await context.run(
            context.owner,
            "edit_content",
            lambda op: claim(op, context.product, token, pending_stale),
        )
    await context.run(
        context.owner, "edit_content", lambda op: discard(op, context.product, token, pending_stale)
    )
    async with database.sessions() as db:
        assert await db.get(GitHubPendingConsent, pending_stale) is None


@pytest.mark.integration
def test_callback_commits_state_before_http_and_stores_scoped_pending() -> None:
    """Only a current initiating session can consume a pending result once."""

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
