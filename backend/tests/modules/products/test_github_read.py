"""Offline GitHub App user-access contract and revocation behavior."""

import asyncio
from dataclasses import replace
from uuid import UUID

import httpx
import pytest
from app.modules.products.tree.github_read import (
    API_ORIGIN,
    API_VERSION,
    Connection,
    GitHubReader,
    UserAuthorization,
)
from app.modules.products.tree.pull_requests import ProviderUnavailable
from pydantic import SecretStr

ACCOUNT, WORKSPACE, PRODUCT, CONNECTION_REV, AUTH_REV, REFERENCE = (
    UUID(int=n) for n in range(1, 7)
)
TOKEN = "synthetic-test-value"


class Records:
    """Mutable fixture represents independent current connection and user grants."""

    def __init__(self) -> None:
        """Start with one scoped connection and user authorization."""
        self.connection: Connection | None = Connection(
            WORKSPACE, PRODUCT, 11, 17, 31, "acme", "widget", CONNECTION_REV
        )
        self.authorization: UserAuthorization | None = UserAuthorization(
            ACCOUNT, WORKSPACE, PRODUCT, 11, 17, CONNECTION_REV, 23, REFERENCE, AUTH_REV
        )
        self.secret: SecretStr | None = SecretStr(TOKEN)

    async def connection_for(self, workspace_id: UUID, product_id: UUID) -> Connection | None:
        """Return the fixture even for foreign scope to exercise independent checking."""
        return self.connection

    async def authorization_for(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> UserAuthorization | None:
        """Return the fixture even for foreign scope to exercise independent checking."""
        return self.authorization

    async def read(self, reference: UUID, account_id: UUID, revision: UUID) -> SecretStr | None:
        """Resolve only the controlled account, reference and authorization revision."""
        if self.authorization is None:
            return None
        if (reference, account_id, revision) != (
            self.authorization.credential_ref,
            self.authorization.account_id,
            self.authorization.revision,
        ):
            return None
        return self.secret


class Connections:
    """Adapt the fixture to the connection protocol."""

    def __init__(self, records: Records) -> None:
        """Keep the controlled state."""
        self.records = records

    async def current(self, workspace_id: UUID, product_id: UUID) -> Connection | None:
        """Read current configuration."""
        return await self.records.connection_for(workspace_id, product_id)


class Authorizations:
    """Adapt the fixture to the individual authorization protocol."""

    def __init__(self, records: Records) -> None:
        """Keep the controlled state."""
        self.records = records

    async def current(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> UserAuthorization | None:
        """Read current authorization."""
        return await self.records.authorization_for(account_id, workspace_id, product_id)


def pull_response() -> dict[str, object]:
    """Representative minimum GitHub pull-request response."""
    return {
        "number": 42,
        "title": "Fix",
        "state": "closed",
        "merged_at": "2026-01-01T00:00:00Z",
        "base": {"repo": {"id": 31}},
        "head": {"sha": "a" * 40, "ref": "feature/checkout"},
    }


class GitHub:
    """Mock transport never reaches the network and records only request paths."""

    def __init__(self) -> None:
        """Start with a valid user, repository and pull request."""
        self.user_id = 23
        self.repositories: list[dict[str, object]] = [{"id": 31, "permissions": {"pull": True}}]
        self.pull: dict[str, object] = pull_response()
        self.status = 200
        self.paths: list[str] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        """Return only the documented GET endpoints from controlled data."""
        assert request.method == "GET"
        assert str(request.url).startswith(API_ORIGIN + "/")
        assert request.headers["x-github-api-version"] == API_VERSION
        assert request.headers["authorization"] == "Bearer " + TOKEN
        assert TOKEN not in str(request.url)
        self.paths.append(request.url.path)
        if self.status == 302:
            return httpx.Response(302, headers={"Location": "https://outside.example/leak"})
        if self.status != 200:
            return httpx.Response(self.status)
        if request.url.path == "/user":
            return httpx.Response(200, json={"id": self.user_id})
        if request.url.path == "/user/installations/17/repositories":
            return httpx.Response(
                200, json={"total_count": len(self.repositories), "repositories": self.repositories}
            )
        if request.url.path == "/repos/acme/widget/pulls/42":
            return httpx.Response(200, json=self.pull)
        raise AssertionError("Unexpected provider endpoint")


def make_reader(records: Records, client: httpx.AsyncClient) -> GitHubReader:
    """Construct the unwired reader using only test-owned boundaries."""
    return GitHubReader(Connections(records), Authorizations(records), records, client)


def test_current_user_repository_and_pr_are_read_without_exposing_credential() -> None:
    """The returned PR preserves GitHub's state and stable selected repository identity."""

    async def run() -> None:
        records, github = Records(), GitHub()
        async with httpx.AsyncClient(transport=httpx.MockTransport(github)) as client:
            reader = make_reader(records, client)
            grant = await reader.current_grant(ACCOUNT, WORKSPACE, PRODUCT)
            assert grant is not None
            result = await reader.lookup(grant, 42)
        assert grant.repository_id == 31
        assert result is not None
        assert (result.title, result.state, result.head_sha, result.head_ref) == (
            "Fix",
            "merged",
            "a" * 40,
            "feature/checkout",
        )
        assert TOKEN not in repr(grant)
        assert str(REFERENCE) not in repr(records.authorization)
        assert github.paths.count("/user/installations/17/repositories") == 3

    asyncio.run(run())


@pytest.mark.parametrize(
    "foreign",
    ["account", "workspace", "product", "app", "installation", "github-user", "repository"],
    ids=str,
)
def test_foreign_scope_or_missing_repository_is_denied(foreign: str) -> None:
    """A valid installation never substitutes for this user's scoped access."""

    async def run() -> None:
        records, github = Records(), GitHub()
        account, workspace, product = ACCOUNT, WORKSPACE, PRODUCT
        if foreign == "account":
            account = UUID(int=100)
        if foreign == "workspace":
            workspace = UUID(int=100)
        if foreign == "product":
            product = UUID(int=100)
        if foreign == "app":
            assert records.authorization is not None
            records.authorization = replace(records.authorization, app_id=12)
        if foreign == "installation":
            assert records.authorization is not None
            records.authorization = replace(records.authorization, installation_id=18)
        if foreign == "github-user":
            github.user_id = 99
        if foreign == "repository":
            github.repositories = []
        async with httpx.AsyncClient(transport=httpx.MockTransport(github)) as client:
            result = await make_reader(records, client).current_grant(account, workspace, product)
        assert result is None
        assert not any(path.startswith("/repos/") for path in github.paths)

    asyncio.run(run())


def test_revocation_and_reconnect_invalidate_an_earlier_grant() -> None:
    """No prior grant survives a revoked or replaced authorization revision."""

    async def run() -> None:
        records, github = Records(), GitHub()
        async with httpx.AsyncClient(transport=httpx.MockTransport(github)) as client:
            reader = make_reader(records, client)
            grant = await reader.current_grant(ACCOUNT, WORKSPACE, PRODUCT)
            assert grant is not None
            records.authorization = None
            assert await reader.lookup(grant, 42) is None
            records.authorization = UserAuthorization(
                ACCOUNT, WORKSPACE, PRODUCT, 11, 17, CONNECTION_REV, 23, REFERENCE, UUID(int=90)
            )
            assert await reader.lookup(grant, 42) is None
            assert not any(path.startswith("/repos/") for path in github.paths)
            reconnected = await reader.current_grant(ACCOUNT, WORKSPACE, PRODUCT)
            assert reconnected is not None
            assert reconnected.authorization_revision != grant.authorization_revision
            assert await reader.lookup(reconnected, 42) is not None

    asyncio.run(run())


def test_mismatched_pr_repository_is_denied() -> None:
    """A response for a different stable repository cannot satisfy the request."""

    async def run() -> None:
        records, github = Records(), GitHub()
        github.pull = {**github.pull, "base": {"repo": {"id": 99}}}
        async with httpx.AsyncClient(transport=httpx.MockTransport(github)) as client:
            reader = make_reader(records, client)
            grant = await reader.current_grant(ACCOUNT, WORKSPACE, PRODUCT)
            assert grant is not None
            result = await reader.lookup(grant, 42)
        assert result is None

    asyncio.run(run())


@pytest.mark.parametrize("status", [302, 429, 500])
def test_redirects_and_dependency_failures_are_unavailable(status: int) -> None:
    """Redirects are never followed and provider errors do not return fake data."""

    async def run() -> None:
        records, github = Records(), GitHub()
        github.status = status
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(github), follow_redirects=True
        ) as client:
            with pytest.raises(ProviderUnavailable) as failure:
                await make_reader(records, client).current_grant(ACCOUNT, WORKSPACE, PRODUCT)
        assert TOKEN not in str(failure.value)
        assert github.paths == ["/user"]

    asyncio.run(run())


def test_access_revoked_while_reading_never_returns_the_pr() -> None:
    """Recheck the user grant after the remote PR read."""

    async def run() -> None:
        records, github = Records(), GitHub()

        def revoke_on_pr(request: httpx.Request) -> httpx.Response:
            response = github(request)
            if request.url.path.startswith("/repos/"):
                records.authorization = None
            return response

        async with httpx.AsyncClient(transport=httpx.MockTransport(revoke_on_pr)) as client:
            reader = make_reader(records, client)
            grant = await reader.current_grant(ACCOUNT, WORKSPACE, PRODUCT)
            assert grant is not None
            result = await reader.lookup(grant, 42)
        assert result is None

    asyncio.run(run())


def test_paginated_repository_access_uses_only_pinned_origin() -> None:
    """Find an explicitly accessible selected repository on a later page."""

    async def run() -> None:
        records, github = Records(), GitHub()
        pages: list[str] = []

        def paginated(request: httpx.Request) -> httpx.Response:
            if request.url.path != "/user/installations/17/repositories":
                return github(request)
            assert request.headers["x-github-api-version"] == API_VERSION
            assert request.url.params["per_page"] == "100"
            page = request.url.params["page"]
            pages.append(page)
            if page == "1":
                repos = [{"id": n, "permissions": {"pull": True}} for n in range(1000, 1100)]
            else:
                repos = [{"id": 31, "permissions": {"pull": True}}]
            return httpx.Response(200, json={"total_count": 101, "repositories": repos})

        async with httpx.AsyncClient(transport=httpx.MockTransport(paginated)) as client:
            grant = await make_reader(records, client).current_grant(ACCOUNT, WORKSPACE, PRODUCT)
        assert grant is not None
        assert pages == ["1", "2"]

    asyncio.run(run())


def test_selected_repository_without_user_read_permission_is_denied() -> None:
    """A repository listed without pull permission does not grant user access."""

    async def run() -> None:
        records, github = Records(), GitHub()
        github.repositories = [{"id": 31, "permissions": {"pull": False}}]
        async with httpx.AsyncClient(transport=httpx.MockTransport(github)) as client:
            grant = await make_reader(records, client).current_grant(ACCOUNT, WORKSPACE, PRODUCT)
        assert grant is None

    asyncio.run(run())


def test_malformed_or_oversized_provider_response_is_unavailable() -> None:
    """Untrusted payloads cannot be presented as a successful provider result."""

    async def run() -> None:
        records = Records()
        for payload in (b"{", b"x" * 1_000_001):

            def respond(request: httpx.Request, *, content: bytes = payload) -> httpx.Response:
                return httpx.Response(200, content=content)

            async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
                with pytest.raises(ProviderUnavailable):
                    await make_reader(records, client).current_grant(ACCOUNT, WORKSPACE, PRODUCT)

    asyncio.run(run())


def test_credential_revoked_during_repository_read_is_denied() -> None:
    """A revoked credential cannot become a grant even if the remote response succeeds."""

    async def run() -> None:
        records, github = Records(), GitHub()

        def revoke_on_repositories(request: httpx.Request) -> httpx.Response:
            response = github(request)
            if request.url.path.endswith("/repositories"):
                records.secret = None
            return response

        async with httpx.AsyncClient(
            transport=httpx.MockTransport(revoke_on_repositories)
        ) as client:
            result = await make_reader(records, client).current_grant(ACCOUNT, WORKSPACE, PRODUCT)
        assert result is None

    asyncio.run(run())


def test_transport_failure_is_sanitized() -> None:
    """Network failures do not expose the user credential."""

    async def run() -> None:
        records = Records()

        def fail(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("transport failed", request=request)

        async with httpx.AsyncClient(transport=httpx.MockTransport(fail)) as client:
            with pytest.raises(ProviderUnavailable) as failure:
                await make_reader(records, client).current_grant(ACCOUNT, WORKSPACE, PRODUCT)
        assert TOKEN not in str(failure.value)

    asyncio.run(run())


def test_connection_reselection_requires_new_user_authorization() -> None:
    """A changed repository connection cannot reuse the prior user's consent."""

    async def run() -> None:
        records, github = Records(), GitHub()
        async with httpx.AsyncClient(transport=httpx.MockTransport(github)) as client:
            reader = make_reader(records, client)
            original = await reader.current_grant(ACCOUNT, WORKSPACE, PRODUCT)
            assert original is not None
            assert records.connection is not None
            records.connection = replace(records.connection, revision=UUID(int=91))
            assert await reader.current_grant(ACCOUNT, WORKSPACE, PRODUCT) is None
            assert await reader.lookup(original, 42) is None
        assert not any(path.startswith("/repos/") for path in github.paths)

    asyncio.run(run())


def test_http_lookup_uses_the_scoped_mock_provider() -> None:
    """The existing HTTP boundary projects only approved pull-request fields."""
    from app.main import create_app
    from app.modules.products.tree.dependencies import _reader
    from app.modules.products.tree.pull_requests import get_provider
    from app.modules.workspaces.public import WorkspaceAccess, WorkspaceOperation
    from fastapi.testclient import TestClient
    from sqlalchemy.ext.asyncio import AsyncSession

    class AuthorizedTree:
        """A resolved workspace and product for an HTTP boundary test."""

        product = type("Product", (), {"id": PRODUCT})()
        operation = WorkspaceOperation(
            AsyncSession(),
            WorkspaceAccess(
                account_id=ACCOUNT, workspace_id=WORKSPACE, workspace_name="Test", role="owner"
            ),
        )

        async def find_specification(self, pbi: UUID) -> None:
            """Accept the selected PBI."""
            assert pbi == UUID(int=99)

    records, github = Records(), GitHub()
    http = httpx.AsyncClient(transport=httpx.MockTransport(github))
    provider = make_reader(records, http)
    app = create_app()
    app.dependency_overrides[_reader] = lambda: AuthorizedTree()
    app.dependency_overrides[get_provider] = lambda: provider
    client = TestClient(app)
    response = client.get(
        f"/api/workspaces/{WORKSPACE}/products/{PRODUCT}/tree/pbis/{UUID(int=99)}/pull-request",
        params={"url": "https://github.com/acme/widget/pull/42"},
    )
    client.close()
    asyncio.run(http.aclose())

    assert response.status_code == 200
    assert response.json() == {
        "provider": "github",
        "title": "Fix",
        "state": "merged",
        "head_sha": "a" * 40,
        "url": "https://github.com/acme/widget/pull/42",
    }
    assert TOKEN not in response.text


@pytest.mark.parametrize("status", [401, 403, 404])
def test_github_denial_never_grants_access(status: int) -> None:
    """Revoked or inaccessible user access is denied without leaking details."""

    async def run() -> None:
        records, github = Records(), GitHub()
        github.status = status
        async with httpx.AsyncClient(transport=httpx.MockTransport(github)) as client:
            result = await make_reader(records, client).current_grant(ACCOUNT, WORKSPACE, PRODUCT)
        assert result is None
        assert github.paths == ["/user"]

    asyncio.run(run())


def test_repository_scan_limit_is_unavailable_not_a_false_grant() -> None:
    """A truncated search for a missing selected repository fails closed."""

    async def run() -> None:
        records, github = Records(), GitHub()
        pages: list[str] = []

        def many_pages(request: httpx.Request) -> httpx.Response:
            if request.url.path != "/user/installations/17/repositories":
                return github(request)
            pages.append(request.url.params["page"])
            repos = [{"id": n, "permissions": {"pull": True}} for n in range(1000, 1100)]
            return httpx.Response(200, json={"total_count": 2001, "repositories": repos})

        async with httpx.AsyncClient(transport=httpx.MockTransport(many_pages)) as client:
            with pytest.raises(ProviderUnavailable):
                await make_reader(records, client).current_grant(ACCOUNT, WORKSPACE, PRODUCT)
        assert len(pages) == 20

    asyncio.run(run())
