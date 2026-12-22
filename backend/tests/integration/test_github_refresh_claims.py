"""Refresh reservation safety using independent PostgreSQL transactions."""

import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from dataclasses import replace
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
)
from app.modules.products.tree.github_callback import OpenOperation
from app.modules.products.tree.github_connections import connect, revoke
from app.modules.products.tree.github_credentials import VerifiedTokens, store_verified
from app.modules.products.tree.github_refresh_claims import (
    RefreshAlreadyClaimed,
    RefreshClaim,
    RefreshScope,
    RefreshUnavailable,
    is_current,
    reserve,
)
from app.modules.products.tree.github_secrets import GitHubSecretsUnavailable
from app.modules.workspaces.access import workspace_operation
from app.modules.workspaces.public import WorkspaceOperation
from app.platform.config import settings
from app.platform.database import transaction
from pydantic import SecretStr
from sqlalchemy import update

from .browser import COOKIE, ORIGIN, _clear_identity, _client
from .database import database, engine
from .test_github_connections import _setup


@pytest.mark.integration
def test_refresh_claim_is_scoped_durable_and_single_writer() -> None:
    """A lost worker cannot cause another reservation for the same generation."""

    async def run() -> None:
        await _clear_identity()
        try:
            async with _client() as owner, _client() as viewer:
                context = await _setup(owner, viewer)
                await context.run(
                    owner,
                    "manage_members",
                    lambda op: connect(op, context.product, context.selection()),
                )
                async with database.sessions() as db:
                    connection = await db.get(
                        GitHubConnection, (context.workspace, context.product)
                    )
                    assert connection is not None
                    connection_revision = connection.revision
                reference = uuid4()
                expires = datetime.now(UTC) + timedelta(hours=1)
                tokens = VerifiedTokens(
                    SecretStr("synthetic-access"),
                    expires,
                    SecretStr("synthetic-refresh"),
                    expires + timedelta(days=1),
                )
                await context.run(
                    owner,
                    "edit_content",
                    lambda op: store_verified(
                        op,
                        context.product,
                        context.proof(context.account, connection_revision, reference),
                        tokens,
                    ),
                )
                async with database.sessions() as db:
                    authorization = await db.get(
                        GitHubAuthorization, (context.workspace, context.product, context.account)
                    )
                    material = await db.get(GitHubCredentialMaterial, reference)
                    assert authorization is not None
                    assert material is not None
                    scope = RefreshScope(
                        context.workspace,
                        context.product,
                        context.account,
                        reference,
                        authorization.revision,
                        connection_revision,
                        material.generation,
                    )
                    ciphertext = material.refresh_ciphertext
                    assert ciphertext is not None
                    assert b"synthetic-refresh" not in ciphertext

                def opener(client: httpx.AsyncClient, token: str | None = None) -> OpenOperation:
                    @asynccontextmanager
                    async def open_operation() -> AsyncGenerator[WorkspaceOperation]:
                        async with (
                            database.sessions() as db,
                            workspace_operation(
                                db,
                                token or client.cookies.get(COOKIE),
                                context.workspace,
                                "read_content",
                            ) as access,
                        ):
                            yield WorkspaceOperation(db, access)

                    return open_operation

                with pytest.raises(RefreshUnavailable):
                    await reserve(opener(viewer), scope)
                with pytest.raises(RefreshUnavailable):
                    await reserve(
                        opener(owner),
                        RefreshScope(
                            scope.workspace_id,
                            scope.product_id,
                            scope.account_id,
                            reference,
                            scope.authorization_revision,
                            connection_revision,
                            uuid4(),
                        ),
                    )
                for changed in (
                    replace(scope, workspace_id=uuid4()),
                    replace(scope, authorization_revision=uuid4()),
                    replace(scope, connection_revision=uuid4()),
                    replace(scope, reference=uuid4()),
                ):
                    with pytest.raises(RefreshUnavailable):
                        await reserve(opener(owner), changed)
                with (
                    patch.object(settings, "github_credential_key_id", "wrong-key"),
                    pytest.raises(GitHubSecretsUnavailable),
                ):
                    await reserve(opener(owner), scope)
                async with database.sessions() as db, transaction(db):
                    await db.execute(
                        update(GitHubCredentialMaterial)
                        .where(GitHubCredentialMaterial.reference == reference)
                        .values(refresh_expires_at=datetime.now(UTC) - timedelta(seconds=1))
                    )
                with pytest.raises(RefreshUnavailable):
                    await reserve(opener(owner), scope)
                async with database.sessions() as db, transaction(db):
                    await db.execute(
                        update(GitHubCredentialMaterial)
                        .where(GitHubCredentialMaterial.reference == reference)
                        .values(
                            refresh_expires_at=expires + timedelta(days=1),
                            refresh_ciphertext=b"corrupt",
                        )
                    )
                with pytest.raises(GitHubSecretsUnavailable):
                    await reserve(opener(owner), scope)
                async with database.sessions() as db, transaction(db):
                    await db.execute(
                        update(GitHubCredentialMaterial)
                        .where(GitHubCredentialMaterial.reference == reference)
                        .values(refresh_ciphertext=ciphertext)
                    )
                async with database.sessions() as db:
                    second_token = create_session(db, context.account, "Second worker")
                    await db.commit()
                results = await asyncio.gather(
                    reserve(opener(owner), scope),
                    reserve(opener(owner, second_token), scope),
                    return_exceptions=True,
                )
                assert sum(isinstance(result, RefreshClaim) for result in results) == 1
                assert sum(isinstance(result, RefreshAlreadyClaimed) for result in results) == 1
                claim = next(result for result in results if isinstance(result, RefreshClaim))
                assert claim.token.get_secret_value() == "synthetic-refresh"
                assert "synthetic-refresh" not in repr(claim)
                assert await context.run(owner, "read_content", lambda op: is_current(op, claim))
                with pytest.raises(RefreshAlreadyClaimed):
                    await reserve(opener(owner), scope)
                async with database.sessions() as db, transaction(db):
                    await db.execute(
                        update(GitHubCredentialMaterial)
                        .where(GitHubCredentialMaterial.reference == reference)
                        .values(refresh_ciphertext=b"corrupt")
                    )
                assert not await context.run(
                    owner, "read_content", lambda op: is_current(op, claim)
                )
                async with database.sessions() as db, transaction(db):
                    await db.execute(
                        update(GitHubCredentialMaterial)
                        .where(GitHubCredentialMaterial.reference == reference)
                        .values(refresh_ciphertext=ciphertext)
                    )
                await context.run(
                    owner,
                    "edit_content",
                    lambda op: revoke(op, context.product, scope.authorization_revision),
                )
                assert not await context.run(
                    owner, "read_content", lambda op: is_current(op, claim)
                )
                with pytest.raises(RefreshUnavailable):
                    await reserve(opener(owner), scope)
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
