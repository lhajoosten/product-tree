"""Unwired GitHub pull request writer; the host must supply verified write permission.

The injected client must keep credentials private and disable request logging.
No credential acquisition or production binding is provided here.
"""

from dataclasses import dataclass
from typing import Protocol
from uuid import UUID

import httpx
from app.modules.products.tree.github_read import (
    API_ORIGIN,
    API_VERSION,
    MAX_RESPONSE_BYTES,
    TIMEOUT_SECONDS,
    GitHubReader,
)
from app.modules.products.tree.pull_requests import Grant
from pydantic import SecretStr


@dataclass(frozen=True)
class Proposal:
    """The exact reviewed content and branch names."""

    head_ref: str
    head_sha: str
    base_ref: str
    title: str
    body: str


class WritePermission(Protocol):
    """Trusted resolver must attest current PR-write authorization for this grant."""

    async def allows(self, grant: Grant) -> bool:
        """Check the account-bound grant and its current permission revisions."""
        ...


class GitHubWriter:
    """Perform a single POST or read evidence under the selected user grant."""

    def __init__(
        self, reader: GitHubReader, permission: WritePermission, client: httpx.AsyncClient
    ) -> None:
        """Borrow a private client and independently verified permission reader."""
        self._reader = reader
        self._permission = permission
        self._client = client

    async def current_grant(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> Grant | None:
        """Delegate individual authorization to the existing reader."""
        return await self._reader.current_grant(account_id, workspace_id, product_id)

    async def lookup_branch(self, grant: Grant, ref: str) -> str | None:
        """Read the exact selected-repository branch."""
        return await self._reader.lookup_branch(grant, ref)

    async def create(self, grant: Grant, proposal: Proposal) -> bytes | None:
        """Make at most one request; None means the outcome is unknown."""
        if not await self._permission.allows(grant):
            return None
        authorized = await self._reader._authorized(
            grant.account_id, grant.workspace_id, grant.product_id
        )
        if authorized is None or authorized.grant != grant:
            return None
        if not await self._reader._selected_repository(grant, authorized.credential):
            return None
        if await self.lookup_branch(grant, proposal.head_ref) != proposal.head_sha:
            return None
        if await self.lookup_branch(grant, proposal.base_ref) is None:
            return None
        if not await self._permission.allows(grant):
            return None
        if (
            await self.current_grant(grant.account_id, grant.workspace_id, grant.product_id)
            != grant
        ):
            return None
        authorized = await self._reader._authorized(
            grant.account_id, grant.workspace_id, grant.product_id
        )
        if authorized is None or authorized.grant != grant:
            return None
        return await self._post(grant, proposal, authorized.credential)

    async def _post(self, grant: Grant, proposal: Proposal, credential: SecretStr) -> bytes | None:
        try:
            async with self._client.stream(
                "POST",
                f"{API_ORIGIN}/repos/{grant.owner}/{grant.repository}/pulls",
                headers={
                    "Accept": "application/vnd.github+json",
                    "X-GitHub-Api-Version": API_VERSION,
                    "Authorization": "Bearer " + credential.get_secret_value(),
                },
                json={
                    "head": proposal.head_ref,
                    "base": proposal.base_ref,
                    "title": proposal.title,
                    "body": proposal.body,
                },
                follow_redirects=False,
                timeout=TIMEOUT_SECONDS,
            ) as response:
                if response.status_code != 201:
                    return None
                data = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(data) + len(chunk) > MAX_RESPONSE_BYTES:
                        return None
                    data.extend(chunk)
                return bytes(data)
        except httpx.HTTPError:
            return None

    async def evidence(self, grant: Grant, number: int) -> bytes | None:
        """Read the explicitly chosen PR and recheck its individual grant."""
        if not 0 < number < 2**63:
            return None
        authorized = await self._reader._authorized(
            grant.account_id, grant.workspace_id, grant.product_id
        )
        if authorized is None or authorized.grant != grant:
            return None
        if not await self._reader._selected_repository(grant, authorized.credential):
            return None
        result = await self._reader._get(
            f"/repos/{grant.owner}/{grant.repository}/pulls/{number}", authorized.credential
        )
        if (
            await self.current_grant(grant.account_id, grant.workspace_id, grant.product_id)
            != grant
        ):
            return None
        return result
