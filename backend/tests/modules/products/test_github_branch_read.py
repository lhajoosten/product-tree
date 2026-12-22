"""Offline checks for exact branch reads under an individual repository grant."""

import asyncio

import httpx
import pytest
from app.modules.products.tree.github_read import valid_branch_ref
from tests.modules.products.test_github_read import (
    ACCOUNT,
    PRODUCT,
    WORKSPACE,
    GitHub,
    Records,
    make_reader,
)


@pytest.mark.parametrize(
    "ref",
    [
        "",
        "@",
        ".hidden",
        "foo.lock",
        "foo..bar",
        "foo//bar",
        "-main",
        "foo bar",
        "foo\\bar",
        "foo@{bar",
        "foo/",
        "foo.",
    ],
)
def test_reject_invalid_refs(ref: str) -> None:
    """Unsafe and invalid branch names cannot reach the provider."""
    assert not valid_branch_ref(ref)


def test_exact_branch_read_is_scoped_and_does_not_follow_ref_or_repository_changes() -> None:
    """Return the head only for the exact name, selected repository and current grant."""

    async def run() -> None:
        github = GitHub()
        repo_id = 31
        branch_name = "feature/payment"

        def handle(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/repos/acme/widget":
                return httpx.Response(200, json={"id": repo_id})
            if request.url.path == "/repos/acme/widget/branches/feature/payment":
                return httpx.Response(200, json={"name": branch_name, "commit": {"sha": "a" * 40}})
            return github(request)

        records = Records()
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            reader = make_reader(records, client)
            grant = await reader.current_grant(ACCOUNT, WORKSPACE, PRODUCT)
            assert grant is not None
            assert await reader.lookup_branch(grant, "feature/payment") == "a" * 40
            branch_name = "different"
            assert await reader.lookup_branch(grant, "feature/payment") is None
            branch_name = "feature/payment"
            repo_id = 999
            assert await reader.lookup_branch(grant, "feature/payment") is None
            repo_id = 31
            records.authorization = None
            assert await reader.lookup_branch(grant, "feature/payment") is None

    asyncio.run(run())


def test_missing_branch_and_grant_revoked_during_read_fail_closed() -> None:
    """A disappeared ref or a revoked user grant never produces a verified head."""

    async def run() -> None:
        github = GitHub()
        records = Records()
        revoke_during_read = False

        def handle(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/repos/acme/widget":
                return httpx.Response(200, json={"id": 31})
            if request.url.path == "/repos/acme/widget/branches/main":
                if revoke_during_read:
                    records.authorization = None
                    return httpx.Response(200, json={"name": "main", "commit": {"sha": "a" * 40}})
                return httpx.Response(404)
            return github(request)

        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            reader = make_reader(records, client)
            grant = await reader.current_grant(ACCOUNT, WORKSPACE, PRODUCT)
            assert grant is not None
            assert await reader.lookup_branch(grant, "main") is None
            revoke_during_read = True
            assert await reader.lookup_branch(grant, "main") is None

    asyncio.run(run())
