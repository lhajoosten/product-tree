"""Unwired, read-only GitHub App user access adapter.

The host must supply current scoped records and a secure credential resolver. No
production configuration or credential acquisition is provided by this module.
"""

import math
import re
from dataclasses import dataclass, field
from typing import Literal, Protocol
from urllib.parse import quote
from uuid import UUID

import httpx
from app.modules.products.tree.pull_requests import Grant, ProviderUnavailable, PullRequest
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, SecretStr, ValidationError

API_ORIGIN = "https://api.github.com"
API_VERSION = "2022-11-28"
PAGE_SIZE = 100
MAX_PAGES = 20
MAX_RESPONSE_BYTES = 1_000_000
TIMEOUT_SECONDS = 10.0
_REPOSITORY_NAME = re.compile(r"[A-Za-z0-9_.-]{1,100}")


def _valid_branch_shape(ref: str) -> bool:
    if not ref or len(ref) > 255 or ref == "@" or ref.startswith("-"):
        return False
    return not (ref.startswith("/") or ref.endswith(("/", ".")) or "//" in ref or ".." in ref)


def valid_branch_ref(ref: str) -> bool:
    """Reject unsafe or invalid short Git branch names without normalizing them."""
    if not _valid_branch_shape(ref):
        return False
    if "@{" in ref or any(ord(char) < 32 or ord(char) == 127 for char in ref):
        return False
    if any(char in ref for char in " ~^:?*[\\"):
        return False
    return all(
        part and not part.startswith(".") and not part.endswith(".lock") for part in ref.split("/")
    )


@dataclass(frozen=True)
class Connection:
    """Product's selected installation and stable repository identity."""

    workspace_id: UUID
    product_id: UUID
    app_id: int
    installation_id: int
    repository_id: int
    owner: str
    repository: str
    revision: UUID


@dataclass(frozen=True)
class UserAuthorization:
    """One Product Tree account's independently authorized GitHub identity."""

    account_id: UUID
    workspace_id: UUID
    product_id: UUID
    app_id: int
    installation_id: int
    connection_revision: UUID
    github_user_id: int
    credential_ref: UUID = field(repr=False)
    revision: UUID


def _matching_records(connection: Connection, authorization: UserAuthorization) -> bool:
    if authorization.app_id != connection.app_id:
        return False
    if authorization.installation_id != connection.installation_id:
        return False
    if authorization.connection_revision != connection.revision:
        return False
    if (
        min(
            connection.app_id,
            connection.installation_id,
            connection.repository_id,
            authorization.github_user_id,
        )
        < 1
    ):
        return False
    if not _REPOSITORY_NAME.fullmatch(connection.owner) or not _REPOSITORY_NAME.fullmatch(
        connection.repository
    ):
        return False
    return connection.owner not in {".", ".."} and connection.repository not in {".", ".."}


class ConnectionReader(Protocol):
    """Read the current, non-revoked connection for exactly one product."""

    async def current(self, workspace_id: UUID, product_id: UUID) -> Connection | None:
        """Return None for missing or disconnected installations."""
        ...


class AuthorizationReader(Protocol):
    """Read a user's current authorization for exactly one scoped connection."""

    async def current(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> UserAuthorization | None:
        """Return None when the user has revoked or has not authorized access."""
        ...


class CredentialReader(Protocol):
    """Resolve an opaque reference only for its account and authorization revision."""

    async def read(self, reference: UUID, account_id: UUID, revision: UUID) -> SecretStr | None:
        """Return None after revocation; never persist or disclose the value here."""
        ...


class _Response(BaseModel):
    model_config = ConfigDict(strict=True, extra="ignore", hide_input_in_errors=True)


class _User(_Response):
    id: int = Field(gt=0)


class _Permissions(_Response):
    pull: bool


class _Repository(_Response):
    id: int = Field(gt=0)
    permissions: _Permissions


class _Repositories(_Response):
    total_count: int = Field(ge=0)
    repositories: list[_Repository]


class _BranchCommit(_Response):
    sha: str = Field(pattern=r"^[a-fA-F0-9]{40}$")


class _Branch(_Response):
    name: str = Field(min_length=1, max_length=255)
    commit: _BranchCommit


class _BaseRepository(_Response):
    id: int = Field(gt=0)


class _Base(_Response):
    repo: _BaseRepository


class _Head(_Response):
    sha: str = Field(pattern=r"^[a-fA-F0-9]{40}$")
    ref: str = Field(min_length=1, max_length=255)


class _PullRequest(_Response):
    number: int = Field(gt=0)
    title: str = Field(min_length=1, max_length=1000)
    state: Literal["open", "closed"]
    merged_at: AwareDatetime | None
    base: _Base
    head: _Head


def _validated_pull_request(
    response: bytes, repository_id: int | None, number: int
) -> _PullRequest | None:
    try:
        pr = _PullRequest.model_validate_json(response)
    except ValidationError:
        raise ProviderUnavailable() from None
    if pr.number != number or pr.base.repo.id != repository_id:
        return None
    if pr.merged_at is not None and pr.state != "closed":
        raise ProviderUnavailable()
    return pr


@dataclass(frozen=True)
class _Authorized:
    grant: Grant
    credential: SecretStr = field(repr=False)


class GitHubReader:
    """Revalidate connection and user access before every read.

    The injected client must be private to this adapter and must not log request
    headers. No default client or production credential source is installed.
    """

    def __init__(
        self,
        connections: ConnectionReader,
        authorizations: AuthorizationReader,
        credentials: CredentialReader,
        client: httpx.AsyncClient,
    ) -> None:
        """Borrow scoped readers and an explicitly supplied HTTP client."""
        self._connections = connections
        self._authorizations = authorizations
        self._credentials = credentials
        self._client = client

    async def _get(
        self, path: str, credential: SecretStr, *, params: dict[str, int] | None = None
    ) -> bytes | None:
        try:
            async with self._client.stream(
                "GET",
                API_ORIGIN + path,
                headers={
                    "Accept": "application/vnd.github+json",
                    "X-GitHub-Api-Version": API_VERSION,
                    "Authorization": "Bearer " + credential.get_secret_value(),
                },
                params=params,
                follow_redirects=False,
                timeout=TIMEOUT_SECONDS,
            ) as response:
                if response.status_code in (401, 403, 404):
                    if response.status_code == 403 and (
                        response.headers.get("x-ratelimit-remaining") == "0"
                        or "retry-after" in response.headers
                    ):
                        raise ProviderUnavailable()
                    return None
                if response.status_code != 200:
                    raise ProviderUnavailable()
                data = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(data) + len(chunk) > MAX_RESPONSE_BYTES:
                        raise ProviderUnavailable()
                    data.extend(chunk)
                return bytes(data)
        except httpx.HTTPError:
            raise ProviderUnavailable() from None

    async def _records(
        self, account: UUID, workspace: UUID, product: UUID
    ) -> tuple[Connection, UserAuthorization] | None:
        connection = await self._connections.current(workspace, product)
        authorization = await self._authorizations.current(account, workspace, product)
        if connection is None or authorization is None:
            return None
        if (connection.workspace_id, connection.product_id) != (workspace, product):
            return None
        if (authorization.account_id, authorization.workspace_id, authorization.product_id) != (
            account,
            workspace,
            product,
        ):
            return None
        if not _matching_records(connection, authorization):
            return None
        return connection, authorization

    async def _has_repository_access(self, connection: Connection, credential: SecretStr) -> bool:
        pages = 1
        for page in range(1, MAX_PAGES + 1):
            response = await self._get(
                f"/user/installations/{connection.installation_id}/repositories",
                credential,
                params={"per_page": PAGE_SIZE, "page": page},
            )
            if response is None:
                return False
            try:
                repos = _Repositories.model_validate_json(response)
            except ValidationError:
                raise ProviderUnavailable() from None
            if len(repos.repositories) > PAGE_SIZE or len(repos.repositories) > repos.total_count:
                raise ProviderUnavailable()
            pages = max(pages, math.ceil(repos.total_count / PAGE_SIZE))
            if any(
                repo.id == connection.repository_id and repo.permissions.pull
                for repo in repos.repositories
            ):
                return True
            if page >= pages:
                return False
        raise ProviderUnavailable()

    async def _authorized(
        self, account: UUID, workspace: UUID, product: UUID
    ) -> _Authorized | None:
        records = await self._records(account, workspace, product)
        if records is None:
            return None
        connection, authorization = records
        credential = await self._credentials.read(
            authorization.credential_ref, account, authorization.revision
        )
        if credential is None:
            return None
        user = await self._get("/user", credential)
        if user is None:
            return None
        try:
            identity = _User.model_validate_json(user)
        except ValidationError:
            raise ProviderUnavailable() from None
        if identity.id != authorization.github_user_id:
            return None
        if not await self._has_repository_access(connection, credential):
            return None
        if await self._records(account, workspace, product) != records:
            return None
        current_credential = await self._credentials.read(
            authorization.credential_ref, account, authorization.revision
        )
        if current_credential is None or current_credential != credential:
            return None
        grant = Grant(
            account,
            workspace,
            product,
            connection.owner,
            connection.repository,
            connection.repository_id,
            connection.revision,
            authorization.revision,
        )
        return _Authorized(grant, credential)

    async def current_grant(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> Grant | None:
        """Return a grant only after verifying user and selected installation access."""
        authorized = await self._authorized(account_id, workspace_id, product_id)
        return authorized.grant if authorized else None

    async def lookup(self, grant: Grant, number: int) -> PullRequest | None:
        """Read one PR, rechecking the grant and stable repository on both sides."""
        if (
            grant.connection_revision is None
            or grant.authorization_revision is None
            or not 0 < number < 2**63
        ):
            return None
        authorized = await self._authorized(grant.account_id, grant.workspace_id, grant.product_id)
        if authorized is None or authorized.grant != grant:
            return None
        response = await self._get(
            f"/repos/{grant.owner}/{grant.repository}/pulls/{number}", authorized.credential
        )
        if response is None:
            return None
        pr = _validated_pull_request(response, grant.repository_id, number)
        if pr is None:
            return None
        checked = await self._authorized(grant.account_id, grant.workspace_id, grant.product_id)
        if checked is None or checked.grant != grant:
            return None
        state: Literal["open", "closed", "merged"] = pr.state
        if pr.merged_at is not None:
            state = "merged"
        return PullRequest(pr.title, state, pr.head.sha, pr.head.ref)

    async def _selected_repository(self, grant: Grant, credential: SecretStr) -> bool:
        response = await self._get(f"/repos/{grant.owner}/{grant.repository}", credential)
        if response is None:
            return False
        try:
            identity = _BaseRepository.model_validate_json(response)
        except ValidationError:
            raise ProviderUnavailable() from None
        return identity.id == grant.repository_id

    async def _branch_head(self, grant: Grant, ref: str, credential: SecretStr) -> str | None:
        root = f"/repos/{grant.owner}/{grant.repository}"
        response = await self._get(f"{root}/branches/{quote(ref, safe='')}", credential)
        if response is None:
            return None
        try:
            branch = _Branch.model_validate_json(response)
        except ValidationError:
            raise ProviderUnavailable() from None
        if branch.name != ref:
            return None
        return branch.commit.sha

    async def lookup_branch(self, grant: Grant, ref: str) -> str | None:
        """Read an exact branch head only under the still-current repository grant."""
        if grant.connection_revision is None or grant.authorization_revision is None:
            return None
        if not valid_branch_ref(ref):
            return None
        authorized = await self._authorized(grant.account_id, grant.workspace_id, grant.product_id)
        if authorized is None or authorized.grant != grant:
            return None
        if not await self._selected_repository(grant, authorized.credential):
            return None
        head = await self._branch_head(grant, ref, authorized.credential)
        if head is None:
            return None
        if not await self._branch_grant_is_current(grant):
            return None
        return head

    async def _branch_grant_is_current(self, grant: Grant) -> bool:
        checked = await self._authorized(grant.account_id, grant.workspace_id, grant.product_id)
        if checked is None or checked.grant != grant:
            return False
        if not await self._selected_repository(grant, checked.credential):
            return False
        checked = await self._authorized(grant.account_id, grant.workspace_id, grant.product_id)
        return checked is not None and checked.grant == grant
