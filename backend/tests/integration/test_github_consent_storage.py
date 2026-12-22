"""Consent and credential foundation against a disposable PostgreSQL database."""

import asyncio
import base64
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from unittest.mock import patch
from uuid import uuid4

import pytest
from app.modules.authn.repositories import create_session
from app.modules.authz.public import PermissionDenied
from app.modules.products.tree.entities import (
    GitHubAuthorization,
    GitHubConsent,
    GitHubCredentialMaterial,
)
from app.modules.products.tree.github_connections import (
    AuthorizationChanged,
    connect,
    disconnect,
    revoke,
)
from app.modules.products.tree.github_consent import ConsentChanged, Consumed, consume, start
from app.modules.products.tree.github_credentials import (
    CredentialReader,
    VerifiedTokens,
    store_verified,
)
from app.modules.products.tree.github_secrets import GitHubSecretsUnavailable
from app.modules.workspaces.public import WorkspaceOperation, WorkspaceResourceNotFound
from app.platform.config import settings
from app.platform.database import transaction
from pydantic import SecretStr
from sqlalchemy import update

from .browser import COOKIE, ORIGIN, _clear_identity, _client
from .database import database, engine
from .test_github_connections import Context, _setup


def _token(context: Context, *, owner: bool = True) -> SecretStr:
    client = context.owner if owner else context.viewer
    value = client.cookies.get(COOKIE)
    assert value is not None
    return SecretStr(value)


async def _connect(context: Context) -> None:
    await context.run(
        context.owner,
        "manage_members",
        lambda op: connect(op, context.product, context.selection()),
    )


async def _consent_cases(context: Context) -> None:
    owner_token, viewer_token = _token(context), _token(context, owner=False)
    with patch.object(settings, "github_client_id", None), pytest.raises(GitHubSecretsUnavailable):
        await context.run(
            context.owner,
            "edit_content",
            lambda op: start(op, context.product, owner_token, "select_repository", (None, None)),
        )
    with pytest.raises(PermissionDenied):
        await context.run(
            context.viewer,
            "edit_content",
            lambda op: start(op, context.product, viewer_token, "select_repository", (None, None)),
        )

    issued = await context.run(
        context.owner,
        "edit_content",
        lambda op: start(op, context.product, owner_token, "select_repository", (None, None)),
    )
    assert issued.state.get_secret_value() not in repr(issued)
    async with database.sessions() as db:
        row = await db.get(GitHubConsent, sha256(issued.state.get_secret_value().encode()).digest())
        assert row is not None
        assert issued.state.get_secret_value().encode() not in row.verifier_ciphertext
        second_token = create_session(db, context.account, "Second browser")
        await db.commit()
    with pytest.raises(ConsentChanged):
        await context.run(
            context.viewer,
            "read_content",
            lambda op: consume(op, context.product, viewer_token, issued.state),
        )
    with pytest.raises(ConsentChanged):
        await context.run(
            context.owner,
            "edit_content",
            lambda op: consume(op, context.product, SecretStr(second_token), issued.state),
        )

    claimed = await context.run(
        context.owner,
        "edit_content",
        lambda op: consume(op, context.product, owner_token, issued.state),
    )
    expected = (
        base64.urlsafe_b64encode(sha256(claimed.verifier.get_secret_value().encode()).digest())
        .rstrip(b"=")
        .decode()
    )
    assert issued.challenge == expected
    assert claimed.verifier.get_secret_value() not in repr(claimed)
    with pytest.raises(ConsentChanged):
        await context.run(
            context.owner,
            "edit_content",
            lambda op: consume(op, context.product, owner_token, issued.state),
        )

    concurrent = await context.run(
        context.owner,
        "edit_content",
        lambda op: start(op, context.product, owner_token, "select_repository", (None, None)),
    )
    results = await asyncio.gather(
        context.run(
            context.owner,
            "edit_content",
            lambda op: consume(op, context.product, owner_token, concurrent.state),
        ),
        context.run(
            context.owner,
            "edit_content",
            lambda op: consume(op, context.product, owner_token, concurrent.state),
        ),
        return_exceptions=True,
    )
    assert sum(isinstance(result, ConsentChanged) for result in results) == 1
    assert sum(isinstance(result, Consumed) for result in results) == 1

    expired = await context.run(
        context.owner,
        "edit_content",
        lambda op: start(op, context.product, owner_token, "select_repository", (None, None)),
    )
    async with database.sessions() as db, transaction(db):
        await db.execute(
            update(GitHubConsent)
            .where(
                GitHubConsent.digest == sha256(expired.state.get_secret_value().encode()).digest()
            )
            .values(expires_at=datetime.now(UTC) - timedelta(seconds=1))
        )
    with pytest.raises(ConsentChanged):
        await context.run(
            context.owner,
            "edit_content",
            lambda op: consume(op, context.product, owner_token, expired.state),
        )

    stale = await context.run(
        context.owner,
        "edit_content",
        lambda op: start(op, context.product, owner_token, "select_repository", (None, None)),
    )
    await _connect(context)
    with pytest.raises(ConsentChanged):
        await context.run(
            context.owner,
            "edit_content",
            lambda op: consume(op, context.product, owner_token, stale.state),
        )


async def _credential_cases(context: Context) -> None:
    async with database.sessions() as db:
        from app.modules.products.tree.entities import GitHubConnection

        connection = await db.get(GitHubConnection, (context.workspace, context.product))
        assert connection is not None
        connection_revision = connection.revision
    with patch.object(settings, "github_app_id", 12), pytest.raises(ConsentChanged):
        await context.run(
            context.owner,
            "edit_content",
            lambda op: start(
                op, context.product, _token(context), "authorize_user", (connection_revision, None)
            ),
        )
    reference = uuid4()
    proof = context.proof(context.account, connection_revision, reference)
    expires = datetime.now(UTC) + timedelta(hours=1)
    tokens = VerifiedTokens(
        SecretStr("synthetic-access"),
        expires,
        SecretStr("synthetic-refresh"),
        expires + timedelta(days=1),
    )
    assert "synthetic-access" not in repr(tokens)
    expired_tokens = VerifiedTokens(
        SecretStr("synthetic-expired"), datetime.now(UTC) - timedelta(seconds=1)
    )
    with pytest.raises(GitHubSecretsUnavailable):
        await context.run(
            context.owner,
            "edit_content",
            lambda op: store_verified(op, context.product, proof, expired_tokens),
        )
    with pytest.raises(WorkspaceResourceNotFound):
        await context.run(
            context.owner,
            "edit_content",
            lambda op: store_verified(
                op, context.product, proof.model_copy(update={"installation_id": 18}), tokens
            ),
        )
    with pytest.raises(GitHubSecretsUnavailable):
        await context.run(
            context.owner,
            "edit_content",
            lambda op: store_verified(
                op, context.product, proof.model_copy(update={"app_id": 12}), tokens
            ),
        )
    await context.run(
        context.owner, "edit_content", lambda op: store_verified(op, context.product, proof, tokens)
    )
    async with database.sessions() as db:
        authorization = await db.get(
            GitHubAuthorization, (context.workspace, context.product, context.account)
        )
        material = await db.get(GitHubCredentialMaterial, reference)
        assert authorization is not None
        assert material is not None
        revision = authorization.revision
        ciphertext = material.access_ciphertext
        assert b"synthetic-access" not in ciphertext
        assert material.refresh_ciphertext is not None
        assert ciphertext[:12] != material.refresh_ciphertext[:12]

    async def read(op: WorkspaceOperation) -> SecretStr | None:
        return await CredentialReader(op, context.product).read(
            reference, context.account, revision
        )

    actual = await context.run(context.owner, "read_content", read)
    assert actual is not None
    assert actual.get_secret_value() == "synthetic-access"
    foreign = await context.run(context.viewer, "read_content", read)
    assert foreign is None
    other_reference = uuid4()
    other_proof = context.proof(context.viewer_id, connection_revision, other_reference)
    other_tokens = VerifiedTokens(SecretStr("other-synthetic-access"), expires)
    await context.run(
        context.viewer,
        "read_content",
        lambda op: store_verified(op, context.product, other_proof, other_tokens),
    )
    async with database.sessions() as db:
        other_material = await db.get(GitHubCredentialMaterial, other_reference)
        other_authorization = await db.get(
            GitHubAuthorization, (context.workspace, context.product, context.viewer_id)
        )
        assert other_material is not None
        assert other_authorization is not None
        other_ciphertext = other_material.access_ciphertext
        other_revision = other_authorization.revision
    async with database.sessions() as db, transaction(db):
        await db.execute(
            update(GitHubCredentialMaterial)
            .where(GitHubCredentialMaterial.reference == reference)
            .values(access_ciphertext=other_ciphertext)
        )
    with pytest.raises(GitHubSecretsUnavailable):
        await context.run(context.owner, "read_content", read)
    async with database.sessions() as db, transaction(db):
        await db.execute(
            update(GitHubCredentialMaterial)
            .where(GitHubCredentialMaterial.reference == reference)
            .values(access_ciphertext=ciphertext)
        )
    with pytest.raises(AuthorizationChanged):
        await context.run(
            context.owner,
            "edit_content",
            lambda op: store_verified(op, context.product, proof, tokens),
        )

    async with database.sessions() as db, transaction(db):
        await db.execute(
            update(GitHubCredentialMaterial)
            .where(GitHubCredentialMaterial.reference == reference)
            .values(access_ciphertext=ciphertext[:-1] + bytes([ciphertext[-1] ^ 1]))
        )
    with pytest.raises(GitHubSecretsUnavailable):
        await context.run(context.owner, "read_content", read)
    async with database.sessions() as db, transaction(db):
        await db.execute(
            update(GitHubCredentialMaterial)
            .where(GitHubCredentialMaterial.reference == reference)
            .values(access_ciphertext=ciphertext, expires_at=expires + timedelta(hours=1))
        )
    with pytest.raises(GitHubSecretsUnavailable):
        await context.run(context.owner, "read_content", read)
    async with database.sessions() as db, transaction(db):
        await db.execute(
            update(GitHubCredentialMaterial)
            .where(GitHubCredentialMaterial.reference == reference)
            .values(expires_at=datetime.now(UTC) - timedelta(seconds=1))
        )
    assert await context.run(context.owner, "read_content", read) is None
    async with database.sessions() as db, transaction(db):
        await db.execute(
            update(GitHubCredentialMaterial)
            .where(GitHubCredentialMaterial.reference == reference)
            .values(expires_at=expires)
        )
    await context.run(
        context.owner, "edit_content", lambda op: revoke(op, context.product, revision)
    )
    assert await context.run(context.owner, "read_content", read) is None

    async def read_other(op: WorkspaceOperation) -> SecretStr | None:
        return await CredentialReader(op, context.product).read(
            other_reference, context.viewer_id, other_revision
        )

    assert await context.run(context.viewer, "read_content", read_other) is not None
    await context.run(
        context.owner,
        "manage_members",
        lambda op: disconnect(op, context.product, connection_revision),
    )
    assert await context.run(context.viewer, "read_content", read_other) is None


@pytest.mark.integration
def test_consent_and_credential_scope() -> None:
    """Use real authorization and transactions without any provider requests."""

    async def run() -> None:
        await _clear_identity()
        try:
            async with _client() as owner, _client() as viewer:
                context = await _setup(owner, viewer)
                await _consent_cases(context)
                await _credential_cases(context)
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
