"""HTTP contract for scoped, read-only pull request lookup."""

from uuid import UUID

import pytest
from app.main import create_app
from app.modules.products.tree.dependencies import _reader
from app.modules.products.tree.pull_requests import Grant, PullRequest, get_provider
from app.modules.workspaces.public import WorkspaceAccess, WorkspaceOperation
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession

ACCOUNT = UUID(int=1)
WORKSPACE = UUID(int=2)
PRODUCT = UUID(int=3)
PBI = UUID(int=4)
URL = "https://github.com/acme/widget/pull/42"


class Tree:
    """A pre-authorized tree for exercising the provider boundary over HTTP."""

    product = type("Product", (), {"id": PRODUCT})()
    operation = WorkspaceOperation(
        AsyncSession(),
        WorkspaceAccess(
            account_id=ACCOUNT, workspace_id=WORKSPACE, workspace_name="Test", role="owner"
        ),
    )

    async def find_specification(self, pbi: UUID):
        """Accept only the selected PBI."""
        from app.modules.workspaces.public import WorkspaceResourceNotFound

        if pbi != PBI:
            raise WorkspaceResourceNotFound()
        return None


class Provider:
    """Controllable current grant and representative PR response."""

    def __init__(self) -> None:
        """Set an authorized fixture grant."""
        self.grant: Grant | None = Grant(ACCOUNT, WORKSPACE, PRODUCT, "acme", "widget")
        self.calls = 0

    async def current_grant(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> Grant | None:
        """Return the controlled grant."""
        return self.grant

    async def lookup(self, grant: Grant, number: int) -> PullRequest | None:
        """Return the controlled result."""
        self.calls += 1
        return PullRequest(title="Fix bug", state="open", head_sha="a" * 40)


def test_scoped_lookup_and_denied_grant() -> None:
    """Only a matching grant can retrieve the PR."""
    api = create_app()
    provider = Provider()
    api.dependency_overrides[_reader] = lambda: Tree()
    api.dependency_overrides[get_provider] = lambda: provider
    client = TestClient(api)
    path = f"/api/workspaces/{WORKSPACE}/products/{PRODUCT}/tree/pbis/{PBI}/pull-request"

    response = client.get(path, params={"url": URL})

    assert response.status_code == 200
    assert response.json() == {
        "provider": "github",
        "title": "Fix bug",
        "state": "open",
        "head_sha": "a" * 40,
        "url": URL,
    }

    provider.grant = Grant(ACCOUNT, WORKSPACE, PRODUCT, "other", "widget")
    denied = client.get(path, params={"url": URL})

    assert denied.status_code == 404
    assert provider.calls == 1


@pytest.mark.parametrize(
    "url",
    [
        "https://evil.example/acme/widget/pull/42",
        "https://github.com/acme/widget/pull/0",
        "https://github.com/acme/widget/pull/42?x=1",
    ],
)
def test_invalid_urls_are_rejected(url: str) -> None:
    """Malformed and foreign-host URLs are rejected."""
    api = create_app()
    api.dependency_overrides[_reader] = lambda: Tree()
    api.dependency_overrides[get_provider] = Provider
    client = TestClient(api)

    response = client.get(
        f"/api/workspaces/{WORKSPACE}/products/{PRODUCT}/tree/pbis/{PBI}/pull-request",
        params={"url": url},
    )

    assert response.status_code == 422


def test_unavailable_provider_does_not_simulate_success() -> None:
    """Unconfigured production explicitly reports unavailable."""
    api = create_app()
    api.dependency_overrides[_reader] = lambda: Tree()
    client = TestClient(api)

    response = client.get(
        f"/api/workspaces/{WORKSPACE}/products/{PRODUCT}/tree/pbis/{PBI}/pull-request",
        params={"url": URL},
    )

    assert response.status_code == 503
    assert response.json()["code"] == "pull_request_provider_unavailable"


@pytest.mark.parametrize(
    "grant",
    [
        None,
        Grant(UUID(int=9), WORKSPACE, PRODUCT, "acme", "widget"),
        Grant(ACCOUNT, UUID(int=9), PRODUCT, "acme", "widget"),
        Grant(ACCOUNT, WORKSPACE, UUID(int=9), "acme", "widget"),
    ],
)
def test_missing_or_foreign_grant_never_fetches(grant: Grant | None) -> None:
    """Missing and foreign grants do not reach the PR provider."""
    api = create_app()
    provider = Provider()
    provider.grant = grant
    api.dependency_overrides[_reader] = lambda: Tree()
    api.dependency_overrides[get_provider] = lambda: provider
    client = TestClient(api)

    response = client.get(
        f"/api/workspaces/{WORKSPACE}/products/{PRODUCT}/tree/pbis/{PBI}/pull-request",
        params={"url": URL},
    )

    assert response.status_code == 404
    assert provider.calls == 0
