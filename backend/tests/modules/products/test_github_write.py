"""The unwired GitHub writer is exercised only through mock HTTP."""

import asyncio
import json
from uuid import UUID

import httpx
from app.modules.products.tree.github_read import GitHubReader, _Authorized
from app.modules.products.tree.github_write import GitHubWriter, Proposal
from app.modules.products.tree.pull_requests import Grant
from pydantic import SecretStr

GRANT = Grant(UUID(int=1), UUID(int=2), UUID(int=3), "acme", "widget", 31, UUID(int=4), UUID(int=5))
PROPOSAL = Proposal("feature/work", "a" * 40, "main", "Title", "Body")


class Reader(GitHubReader):
    """Controlled authorization and ref checks for the transport boundary."""

    def __init__(self) -> None:
        """Initialize independent test state."""
        self.head = "a" * 40
        self.authorized = True

    async def _authorized(
        self, account: UUID, workspace: UUID, product: UUID
    ) -> _Authorized | None:
        if not self.authorized:
            return None
        return _Authorized(GRANT, SecretStr("synthetic-token"))

    async def _selected_repository(self, grant: Grant, credential: SecretStr) -> bool:
        return True

    async def current_grant(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> Grant | None:
        """Return the controlled grant."""
        if not self.authorized:
            return None
        return GRANT

    async def lookup_branch(self, grant: Grant, ref: str) -> str | None:
        """Return the controlled branch head."""
        if ref == "feature/work":
            return self.head
        return "b" * 40 if ref == "main" else None


class Permission:
    """Controlled explicit write permission."""

    allowed = True

    async def allows(self, grant: Grant) -> bool:
        """Return the current test decision."""
        return self.allowed


def test_writer_posts_exact_reviewed_content_once() -> None:
    """The request carries the frozen ref, base and content with no redirects."""

    async def run() -> None:
        seen: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            return httpx.Response(201, json={"id": 99, "number": 12})

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            result = await GitHubWriter(Reader(), Permission(), client).create(GRANT, PROPOSAL)

        assert result is not None
        assert len(seen) == 1
        assert seen[0].url.path == "/repos/acme/widget/pulls"
        assert json.loads(seen[0].content) == {
            "head": "feature/work",
            "base": "main",
            "title": "Title",
            "body": "Body",
        }
        assert seen[0].headers["x-github-api-version"] == "2022-11-28"

    asyncio.run(run())


def test_moved_head_or_revoked_permission_never_posts() -> None:
    """Fail closed before HTTP when the reviewed head or permission changed."""

    async def run() -> None:
        seen: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            return httpx.Response(201)

        reader, permission = Reader(), Permission()
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            writer = GitHubWriter(reader, permission, client)
            reader.head = "c" * 40
            assert await writer.create(GRANT, PROPOSAL) is None
            reader.head = "a" * 40
            permission.allowed = False
            assert await writer.create(GRANT, PROPOSAL) is None
            permission.allowed = True
            reader.authorized = False
            assert await writer.create(GRANT, PROPOSAL) is None
        assert seen == []

    asyncio.run(run())


def test_lost_response_is_unknown_without_retry() -> None:
    """A transport failure can follow provider success and is never retried."""

    async def run() -> None:
        calls = 0

        def handler(request: httpx.Request) -> httpx.Response:
            nonlocal calls
            calls += 1
            raise httpx.ReadTimeout("lost", request=request)

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            result = await GitHubWriter(Reader(), Permission(), client).create(GRANT, PROPOSAL)
        assert result is None
        assert calls == 1

    asyncio.run(run())


def test_reconciliation_reads_only_selected_number() -> None:
    """Evidence is retrieved from the selected repository without mutation."""

    async def run() -> None:
        seen: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            return httpx.Response(200, json={"id": 99, "number": 12})

        reader = Reader()
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            reader._client = client
            result = await GitHubWriter(reader, Permission(), client).evidence(GRANT, 12)

        assert result is not None
        assert json.loads(result) == {"id": 99, "number": 12}
        assert len(seen) == 1
        assert seen[0].method == "GET"
        assert seen[0].url.path == "/repos/acme/widget/pulls/12"

    asyncio.run(run())
