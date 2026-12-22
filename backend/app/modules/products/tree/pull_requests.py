"""Read-only provider boundary for an explicitly authorized GitHub repository."""

import re
from dataclasses import dataclass
from typing import Annotated, Literal, Protocol
from uuid import UUID

from app.modules.products.tree.repositories import TreeReader
from app.modules.workspaces.public import WorkspaceResourceNotFound
from app.platform.exceptions import DependencyException, InvalidException
from fastapi import Depends
from pydantic import BaseModel, Field


@dataclass(frozen=True)
class Grant:
    """Current external access for one account, product and selected repository."""

    account_id: UUID
    workspace_id: UUID
    product_id: UUID
    owner: str
    repository: str
    repository_id: int | None = None
    connection_revision: UUID | None = None
    authorization_revision: UUID | None = None


@dataclass(frozen=True)
class PullRequest:
    """Provider-supplied immutable read result."""

    title: str
    state: Literal["open", "closed", "merged"]
    head_sha: str
    head_ref: str | None = None


class InvalidPullRequestUrl(InvalidException):
    """The supplied URL is not a canonical GitHub pull request URL."""

    code = "invalid_pull_request_url"
    message = "Enter a valid GitHub pull request URL."


class ProviderUnavailable(DependencyException):
    """The GitHub provider is not configured or cannot serve requests."""

    code = "pull_request_provider_unavailable"
    message = "GitHub pull request lookup is unavailable."


class Provider(Protocol):
    """A provider must resolve current access and recheck it while fetching."""

    async def current_grant(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> Grant | None:
        """Return the selected repository only while its external grant is valid."""
        ...

    async def lookup(self, grant: Grant, number: int) -> PullRequest | None:
        """Recheck the grant and read the PR, returning None when access or the PR is missing."""
        ...


def get_provider() -> Provider | None:
    """Production has no GitHub connection until an adapter is configured."""
    return None


type PullRequestProvider = Annotated[Provider | None, Depends(get_provider)]


class PullRequestView(BaseModel):
    """The safe read-only fields shown for a pull request."""

    provider: Literal["github"] = "github"
    title: str = Field(min_length=1, max_length=1000)
    state: Literal["open", "closed", "merged"]
    head_sha: str = Field(pattern=r"^[0-9a-fA-F]{40}$")
    url: str


@dataclass(frozen=True)
class ResolvedPullRequest:
    """Provider response and verified external identity for this request."""

    grant: Grant
    number: int
    pull_request: PullRequest
    url: str


async def resolve(
    tree: TreeReader, pbi_id: UUID, task_id: UUID | None, url: str, provider: Provider | None
) -> ResolvedPullRequest:
    """Resolve the work and external grant before fetching the pull request."""
    match = re.fullmatch(
        r"https://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)/pull/([1-9][0-9]*)", url
    )
    if match is None:
        raise InvalidPullRequestUrl()
    spec = await tree.find_specification(pbi_id)
    if task_id is not None and (spec is None or await tree.find_task(spec.id, task_id) is None):
        raise WorkspaceResourceNotFound()
    if provider is None:
        raise ProviderUnavailable()
    access = tree.operation.access
    grant = await provider.current_grant(access.account_id, access.workspace_id, tree.product.id)
    if grant is None or (grant.account_id, grant.workspace_id, grant.product_id) != (
        access.account_id,
        access.workspace_id,
        tree.product.id,
    ):
        raise WorkspaceResourceNotFound()
    owner, repository, number = match.groups()
    if (grant.owner.lower(), grant.repository.lower()) != (owner.lower(), repository.lower()):
        raise WorkspaceResourceNotFound()
    result = await provider.lookup(grant, int(number))
    if result is None:
        raise WorkspaceResourceNotFound()
    return ResolvedPullRequest(grant, int(number), result, url)


async def lookup(
    tree: TreeReader, pbi_id: UUID, task_id: UUID | None, url: str, provider: Provider | None
) -> PullRequestView:
    """Project the authorized lookup without persisting an association."""
    resolved = await resolve(tree, pbi_id, task_id, url, provider)
    result = resolved.pull_request
    return PullRequestView(
        title=result.title, state=result.state, head_sha=result.head_sha, url=url
    )
