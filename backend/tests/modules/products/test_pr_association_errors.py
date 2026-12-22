"""Fail closed before any association query when external access is incomplete."""

from uuid import UUID

import pytest
from app.main import create_app
from app.modules.products.tree.dependencies import _reader
from app.modules.products.tree.pull_requests import Grant, PullRequest, get_provider
from app.modules.workspaces.public import WorkspaceAccess, WorkspaceOperation
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession

ACCOUNT, WORKSPACE, PRODUCT, PBI = (UUID(int=n) for n in range(1, 5))
URL = "https://github.com/acme/project/pull/42"


class Tree:
    """An already-authorized product for testing the external boundary."""

    product = type("Product", (), {"id": PRODUCT})()
    operation = WorkspaceOperation(
        AsyncSession(),
        WorkspaceAccess(
            account_id=ACCOUNT, workspace_id=WORKSPACE, workspace_name="Test", role="owner"
        ),
    )

    async def find_specification(self, pbi: UUID) -> None:
        """Accept the selected PBI without requiring a specification."""
        assert pbi == PBI


class Provider:
    """An explicitly controlled grant and PR."""

    def __init__(self, grant: Grant | None, result: PullRequest | None) -> None:
        """Set the provider response for this request."""
        self.grant = grant
        self.result = result

    async def current_grant(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> Grant | None:
        """Return only the test grant."""
        return self.grant

    async def lookup(self, grant: Grant, number: int) -> PullRequest | None:
        """Return the test PR or report it absent."""
        return self.result


@pytest.mark.parametrize(
    ("grant", "result", "status"),
    [
        (None, PullRequest("Fix", "open", "a" * 40, "feature"), 404),
        (
            Grant(ACCOUNT, WORKSPACE, PRODUCT, "other", "project", 1),
            PullRequest("Fix", "open", "a" * 40, "feature"),
            404,
        ),
        (Grant(ACCOUNT, WORKSPACE, PRODUCT, "acme", "project", 1), None, 404),
        (
            Grant(ACCOUNT, WORKSPACE, PRODUCT, "acme", "project"),
            PullRequest("Fix", "open", "a" * 40, "feature"),
            503,
        ),
        (
            Grant(ACCOUNT, WORKSPACE, PRODUCT, "acme", "project", 1),
            PullRequest("Fix", "open", "a" * 40),
            503,
        ),
    ],
    ids=[
        "revoked-grant",
        "foreign-repository",
        "missing-pr",
        "missing-repository-id",
        "missing-head-branch",
    ],
)
def test_incomplete_provider_access_does_not_return_associations(
    grant: Grant | None, result: PullRequest | None, status: int
) -> None:
    """Reject unavailable or unauthorized provider data before database access."""
    app = create_app()
    app.dependency_overrides[_reader] = lambda: Tree()
    app.dependency_overrides[get_provider] = lambda: Provider(grant, result)
    client = TestClient(app)

    response = client.get(
        f"/api/workspaces/{WORKSPACE}/products/{PRODUCT}/tree/pbis/{PBI}/pull-request/associations",
        params={"url": URL},
    )

    assert response.status_code == status
