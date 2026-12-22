"""Connection lifecycle within authenticated product and membership boundaries."""

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Literal
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx
import pytest
from app.modules.authz.public import PermissionDenied
from app.modules.products.entities import Product
from app.modules.products.tree.entities import (
    GitHubAuthorization,
    GitHubConnection,
    GitHubCredentialReference,
)
from app.modules.products.tree.github_connections import (
    AuthorizationChanged,
    AuthorizationReader,
    ConnectionChanged,
    ConnectionReader,
    VerifiedRepository,
    VerifiedUserAuthorization,
    authorization_revision,
    authorize,
    connect,
    connection_revision,
    disconnect,
    revoke,
)
from app.modules.products.tree.github_read import GitHubReader
from app.modules.products.tree.pull_requests import Grant, get_provider
from app.modules.workspaces.access import workspace_operation
from app.modules.workspaces.public import (
    WorkspaceAccess,
    WorkspaceOperation,
    WorkspaceResourceNotFound,
)
from app.platform.config import settings
from pydantic import SecretStr
from sqlalchemy import func, select, update

from .browser import (
    COOKIE,
    ORIGIN,
    Authenticator,
    _bootstrap,
    _clear_identity,
    _client,
    _enroll,
    _sign_in,
)
from .database import database, engine

type Permission = Literal["read_content", "edit_content", "manage_members"]


@dataclass(frozen=True)
class Context:
    """Two authenticated members and one product."""

    owner: httpx.AsyncClient
    viewer: httpx.AsyncClient
    account: UUID
    viewer_id: UUID
    workspace: UUID
    product: UUID

    async def run[T](
        self,
        client: httpx.AsyncClient,
        permission: Permission,
        action: Callable[[WorkspaceOperation], Awaitable[T]],
    ) -> T:
        """Run a single verified transaction with the selected actor."""
        async with (
            database.sessions() as db,
            workspace_operation(
                db, client.cookies.get(COOKIE), self.workspace, permission
            ) as access,
        ):
            return await action(WorkspaceOperation(db, access))

    def selection(self) -> VerifiedRepository:
        """Build facts supplied by a hypothetical trusted installer verifier."""
        return VerifiedRepository(
            workspace_id=self.workspace,
            product_id=self.product,
            app_id=11,
            installation_id=17,
            repository_id=31,
            owner="acme",
            repository="widget",
        )

    def proof(
        self, account: UUID, revision: UUID, reference: UUID, expected: UUID | None = None
    ) -> VerifiedUserAuthorization:
        """Build facts supplied by a hypothetical trusted per-user consent flow."""
        return VerifiedUserAuthorization(
            workspace_id=self.workspace,
            product_id=self.product,
            account_id=account,
            app_id=11,
            installation_id=17,
            connection_revision=revision,
            github_user_id=23,
            credential_ref=reference,
            expected_revision=expected,
        )


async def _setup(owner: httpx.AsyncClient, viewer: httpx.AsyncClient) -> Context:
    _, account, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"
    product = (await owner.post(root + "/products", json={"name": "Product"})).json()["id"]
    invitation = await owner.post(root + "/invitations", json={"role": "viewer"})
    key = Authenticator()
    await _enroll(viewer, invitation.json()["token"], "Viewer", key)
    assert (await _sign_in(viewer, key)).status_code == 204
    viewer_id = UUID((await viewer.get("/api/auth/session")).json()["account"]["id"])
    return Context(owner, viewer, account, viewer_id, UUID(workspace), UUID(product))


async def _state(context: Context) -> tuple[GitHubConnection | None, GitHubAuthorization | None]:
    async with database.sessions() as db:
        connection = await db.get(GitHubConnection, (context.workspace, context.product))
        authorization = await db.get(
            GitHubAuthorization, (context.workspace, context.product, context.viewer_id)
        )
        return connection, authorization


async def _exercise(context: Context) -> None:
    selection = context.selection()
    assert get_provider() is None
    with pytest.raises(PermissionDenied):
        await context.run(
            context.viewer, "read_content", lambda op: connect(op, context.product, selection)
        )
    with pytest.raises(WorkspaceResourceNotFound):
        await context.run(
            context.owner, "manage_members", lambda op: connect(op, uuid4(), selection)
        )
    with pytest.raises(WorkspaceResourceNotFound):
        await context.run(
            context.owner,
            "manage_members",
            lambda op: connect(
                op, context.product, selection.model_copy(update={"workspace_id": uuid4()})
            ),
        )

    await asyncio.gather(
        *(
            context.run(
                context.owner, "manage_members", lambda op: connect(op, context.product, selection)
            )
            for _ in range(2)
        )
    )
    first, _ = await _state(context)
    assert first is not None
    assert first.active
    first_revision = first.revision
    await context.run(
        context.owner, "manage_members", lambda op: connect(op, context.product, selection)
    )
    same, _ = await _state(context)
    assert same is not None
    assert same.revision == first_revision
    async with database.sessions() as db:
        assert await db.scalar(select(func.count()).select_from(GitHubConnection)) == 1

    reference = uuid4()
    proof = context.proof(context.viewer_id, first_revision, reference)
    with pytest.raises(WorkspaceResourceNotFound):
        await context.run(
            context.owner, "read_content", lambda op: authorize(op, context.product, proof)
        )
    with pytest.raises(WorkspaceResourceNotFound):
        await context.run(
            context.viewer,
            "read_content",
            lambda op: authorize(
                op, context.product, proof.model_copy(update={"connection_revision": uuid4()})
            ),
        )
    await asyncio.gather(
        *(
            context.run(
                context.viewer, "read_content", lambda op: authorize(op, context.product, proof)
            )
            for _ in range(2)
        )
    )
    _, auth = await _state(context)
    assert auth is not None
    assert auth.active
    first_auth = auth.revision
    assert str(reference) not in repr(proof)
    async with database.sessions() as db:
        assert await db.scalar(select(func.count()).select_from(GitHubAuthorization)) == 1

    async def read(op: WorkspaceOperation) -> None:
        conn_reader, auth_reader = (
            ConnectionReader(op, context.product),
            AuthorizationReader(op, context.product),
        )
        assert await conn_reader.current(context.workspace, context.product) is not None
        current = await auth_reader.current(context.viewer_id, context.workspace, context.product)
        assert current is not None
        assert current.revision == first_auth
        assert (
            await auth_reader.current(context.account, context.workspace, context.product) is None
        )
        assert await auth_reader.current(context.viewer_id, uuid4(), context.product) is None
        assert await conn_reader.current(context.workspace, uuid4()) is None

    await context.run(context.viewer, "read_content", read)

    expected_ref = reference

    class CredentialFixture:
        async def read(self, reference: UUID, account_id: UUID, revision: UUID) -> SecretStr | None:
            if (reference, account_id, revision) != (expected_ref, context.viewer_id, first_auth):
                return None
            return SecretStr("synthetic-fixture")

    def github(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "api.github.com"
        assert request.method == "GET"
        if request.url.path == "/user":
            return httpx.Response(200, json={"id": 23})
        if request.url.path == "/user/installations/17/repositories":
            return httpx.Response(
                200,
                json={
                    "total_count": 1,
                    "repositories": [{"id": 31, "permissions": {"pull": True}}],
                },
            )
        if request.url.path == "/repos/acme/widget/pulls/42":
            return httpx.Response(
                200,
                json={
                    "number": 42,
                    "title": "Example",
                    "state": "open",
                    "merged_at": None,
                    "base": {"repo": {"id": 31}},
                    "head": {"sha": "a" * 40, "ref": "feature"},
                },
            )
        raise AssertionError("Unexpected endpoint")

    async def provider_read(op: WorkspaceOperation) -> Grant:
        async with httpx.AsyncClient(transport=httpx.MockTransport(github)) as client:
            reader = GitHubReader(
                ConnectionReader(op, context.product),
                AuthorizationReader(op, context.product),
                CredentialFixture(),
                client,
            )
            grant = await reader.current_grant(
                context.viewer_id, context.workspace, context.product
            )
            assert grant is not None
            result = await reader.lookup(grant, 42)
            assert result is not None
            assert result.title == "Example"
            return grant

    external_grant = await context.run(context.viewer, "read_content", provider_read)
    with pytest.raises(AuthorizationChanged):
        await context.run(
            context.owner,
            "read_content",
            lambda op: authorize(
                op, context.product, context.proof(context.account, first_revision, reference)
            ),
        )

    with pytest.raises(AuthorizationChanged):
        await context.run(
            context.viewer, "read_content", lambda op: revoke(op, context.product, uuid4())
        )
    await context.run(
        context.viewer, "read_content", lambda op: revoke(op, context.product, first_auth)
    )
    await context.run(
        context.viewer, "read_content", lambda op: revoke(op, context.product, first_auth)
    )

    async def reject_old_provider_grant(op: WorkspaceOperation) -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(github)) as client:
            reader = GitHubReader(
                ConnectionReader(op, context.product),
                AuthorizationReader(op, context.product),
                CredentialFixture(),
                client,
            )
            assert await reader.lookup(external_grant, 42) is None

    await context.run(context.viewer, "read_content", reject_old_provider_grant)
    _, revoked = await _state(context)
    assert revoked is not None
    assert not revoked.active
    assert (
        await context.run(
            context.viewer, "read_content", lambda op: authorization_revision(op, context.product)
        )
        == revoked.revision
    )
    assert (
        await context.run(
            context.owner, "read_content", lambda op: authorization_revision(op, context.product)
        )
        is None
    )
    with pytest.raises(AuthorizationChanged):
        await context.run(
            context.viewer, "read_content", lambda op: authorize(op, context.product, proof)
        )
    with pytest.raises(AuthorizationChanged):
        await context.run(
            context.viewer,
            "read_content",
            lambda op: authorize(
                op,
                context.product,
                proof.model_copy(update={"expected_revision": revoked.revision}),
            ),
        )
    fresh_proof = context.proof(context.viewer_id, first_revision, uuid4(), revoked.revision)
    await context.run(
        context.viewer, "read_content", lambda op: authorize(op, context.product, fresh_proof)
    )
    _, restored = await _state(context)
    assert restored is not None
    assert restored.active
    assert restored.revision != first_auth

    with pytest.raises(ConnectionChanged):
        await context.run(
            context.owner, "manage_members", lambda op: disconnect(op, context.product, uuid4())
        )
    await context.run(
        context.owner, "manage_members", lambda op: disconnect(op, context.product, first_revision)
    )
    await context.run(
        context.owner, "manage_members", lambda op: disconnect(op, context.product, first_revision)
    )
    disconnected, _ = await _state(context)
    assert disconnected is not None
    assert not disconnected.active
    assert (
        await context.run(
            context.owner, "read_content", lambda op: connection_revision(op, context.product)
        )
        == disconnected.revision
    )
    with pytest.raises(PermissionDenied):
        await context.run(
            context.viewer, "read_content", lambda op: connection_revision(op, context.product)
        )
    with pytest.raises(ConnectionChanged):
        await context.run(
            context.owner, "manage_members", lambda op: connect(op, context.product, selection)
        )
    await context.run(
        context.owner,
        "manage_members",
        lambda op: connect(
            op,
            context.product,
            selection.model_copy(update={"expected_revision": disconnected.revision}),
        ),
    )
    reconnected, stale = await _state(context)
    assert reconnected is not None
    assert reconnected.active
    assert reconnected.revision != first_revision
    assert stale is not None
    assert stale.active

    async def no_stale_grant(op: WorkspaceOperation) -> None:
        assert (
            await AuthorizationReader(op, context.product).current(
                context.viewer_id, context.workspace, context.product
            )
            is None
        )

    await context.run(context.viewer, "read_content", no_stale_grant)
    with pytest.raises(WorkspaceResourceNotFound):
        await context.run(
            context.viewer, "read_content", lambda op: authorize(op, context.product, fresh_proof)
        )
    renewed = context.proof(context.viewer_id, reconnected.revision, uuid4(), stale.revision)
    await context.run(
        context.viewer, "read_content", lambda op: authorize(op, context.product, renewed)
    )

    async with database.sessions() as db:
        current = await db.get(
            GitHubAuthorization, (context.workspace, context.product, context.viewer_id)
        )
        assert current is not None
        assert current.active
        assert current.connection_revision == reconnected.revision
        ledger = list(
            (
                await db.scalars(
                    select(GitHubCredentialReference).where(
                        GitHubCredentialReference.account_id == context.viewer_id
                    )
                )
            ).all()
        )
        assert {item.reference for item in ledger} == {
            reference,
            fresh_proof.credential_ref,
            renewed.credential_ref,
        }
        assert (
            next(item for item in ledger if item.reference == reference).authorization_revision
            == first_auth
        )

    async with database.sessions.begin() as db:
        await db.execute(
            update(Product).where(Product.id == context.product).values(retirement_id=uuid4())
        )

    async def retired_product_is_hidden(op: WorkspaceOperation) -> None:
        assert (
            await ConnectionReader(op, context.product).current(context.workspace, context.product)
            is None
        )
        assert (
            await AuthorizationReader(op, context.product).current(
                context.viewer_id, context.workspace, context.product
            )
            is None
        )

    await context.run(context.viewer, "read_content", retired_product_is_hidden)
    async with database.sessions.begin() as db:
        await db.execute(
            update(Product).where(Product.id == context.product).values(retirement_id=None)
        )

    removed = await context.owner.delete(
        f"/api/workspaces/{context.workspace}/members/{context.viewer_id}"
    )
    assert removed.status_code == 204
    async with database.sessions() as db:
        assert (
            await db.get(
                GitHubAuthorization, (context.workspace, context.product, context.viewer_id)
            )
            is None
        )
        assert (
            await db.scalar(
                select(func.count())
                .select_from(GitHubCredentialReference)
                .where(GitHubCredentialReference.account_id == context.viewer_id)
            )
            == 3
        )
    with pytest.raises(WorkspaceResourceNotFound):
        await context.run(context.viewer, "read_content", no_stale_grant)
    async with database.sessions() as db:
        stale_access = WorkspaceAccess(
            account_id=context.viewer_id,
            workspace_id=context.workspace,
            workspace_name="Test",
            role="viewer",
        )
        stale_op = WorkspaceOperation(db, stale_access)
        assert (
            await ConnectionReader(stale_op, context.product).current(
                context.workspace, context.product
            )
            is None
        )
        assert (
            await AuthorizationReader(stale_op, context.product).current(
                context.viewer_id, context.workspace, context.product
            )
            is None
        )


@pytest.mark.integration
def test_connection_lifecycle() -> None:
    """Verify concurrency, scope, revocation and reconnect against real PostgreSQL."""

    async def verify() -> None:
        await _clear_identity()
        try:
            async with _client() as owner, _client() as viewer:
                await _exercise(await _setup(owner, viewer))
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(verify())
