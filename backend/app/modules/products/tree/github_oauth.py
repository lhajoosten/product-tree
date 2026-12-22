"""Bounded GitHub App OAuth exchange and discovery with an injected client."""

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Literal
from urllib.parse import urlencode

import httpx
from app.modules.products.tree.github_read import (
    API_ORIGIN,
    API_VERSION,
    MAX_PAGES,
    MAX_RESPONSE_BYTES,
    PAGE_SIZE,
    TIMEOUT_SECONDS,
)
from app.modules.products.tree.github_secrets import GitHubSecretsUnavailable
from pydantic import BaseModel, ConfigDict, Field, SecretStr, ValidationError

AUTHORIZE_URL = "https://github.com/login/oauth/authorize"
TOKEN_URL = "https://github.com/login/oauth/access_token"


class _Response(BaseModel):
    model_config = ConfigDict(strict=True, extra="ignore", hide_input_in_errors=True)


class _Token(_Response):
    access_token: SecretStr
    token_type: Literal["bearer"]
    expires_in: int = Field(gt=0, le=31536000)
    refresh_token: SecretStr
    refresh_token_expires_in: int = Field(gt=0, le=31536000)


class _User(_Response):
    id: int = Field(gt=0, lt=2**63)
    login: str = Field(min_length=1, max_length=100)


class _Installation(_Response):
    id: int = Field(gt=0, lt=2**63)
    app_id: int = Field(gt=0, lt=2**63)
    suspended_at: str | None


class _Installations(_Response):
    total_count: int = Field(ge=0)
    installations: list[_Installation]


class _Owner(_Response):
    login: str = Field(min_length=1, max_length=100)


class _Permission(_Response):
    pull: bool


class _Repository(_Response):
    id: int = Field(gt=0, lt=2**63)
    name: str = Field(min_length=1, max_length=100)
    owner: _Owner
    permissions: _Permission


class _Repositories(_Response):
    total_count: int = Field(ge=0)
    repositories: list[_Repository]


@dataclass(frozen=True)
class ExchangeRequest:
    """Trusted server configuration and one-use callback secrets."""

    client_id: str
    client_secret: SecretStr = field(repr=False)
    code: SecretStr = field(repr=False)
    verifier: SecretStr = field(repr=False)
    callback: str


@dataclass(frozen=True)
class _HttpRequest:
    method: str
    url: str
    headers: dict[str, str] = field(repr=False)
    data: dict[str, str] | None = field(default=None, repr=False)
    params: dict[str, int] | None = None


@dataclass(frozen=True)
class Tokens:
    """Short-lived response values, never safe to serialize or log."""

    access: SecretStr = field(repr=False)
    refresh: SecretStr = field(repr=False)
    expires_at: datetime
    refresh_expires_at: datetime


@dataclass(frozen=True)
class Candidate:
    """Repository identity established by the provider under a user grant."""

    installation_id: int
    repository_id: int
    owner: str
    repository: str


@dataclass(frozen=True)
class Discovery:
    """GitHub user and accessible repositories, not yet confirmed by the user."""

    user_id: int
    login: str
    candidates: tuple[Candidate, ...]


def authorization_url(client_id: str, callback: str, state: SecretStr, challenge: str) -> str:
    """Build the fixed GitHub authorization URL with S256 PKCE."""
    return (
        AUTHORIZE_URL
        + "?"
        + urlencode(
            {
                "client_id": client_id,
                "redirect_uri": callback,
                "state": state.get_secret_value(),
                "code_challenge": challenge,
                "code_challenge_method": "S256",
            }
        )
    )


def _check_page(page: int, total: int, count: int) -> None:
    """Reject truncated pages rather than presenting incomplete evidence."""
    expected = min(PAGE_SIZE, max(0, total - (page - 1) * PAGE_SIZE))
    if count != expected:
        raise GitHubSecretsUnavailable()


class GitHubOAuth:
    """Use a private client with no redirects, bounded responses and no logging."""

    def __init__(self, client: httpx.AsyncClient) -> None:
        """Borrow a private, explicitly configured HTTP client."""
        self._client = client

    async def _request(self, request: _HttpRequest) -> bytes:
        try:
            async with self._client.stream(
                request.method,
                request.url,
                headers=request.headers,
                data=request.data,
                params=request.params,
                follow_redirects=False,
                timeout=TIMEOUT_SECONDS,
            ) as response:
                if response.status_code != 200:
                    raise GitHubSecretsUnavailable()
                result = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(result) + len(chunk) > MAX_RESPONSE_BYTES:
                        raise GitHubSecretsUnavailable()
                    result.extend(chunk)
                return bytes(result)
        except httpx.HTTPError:
            raise GitHubSecretsUnavailable() from None

    async def exchange(self, request: ExchangeRequest) -> Tokens:
        """Exchange once; malformed or non-expiring responses fail closed."""
        body = await self._request(
            _HttpRequest(
                "POST",
                TOKEN_URL,
                headers={"Accept": "application/json"},
                data={
                    "client_id": request.client_id,
                    "client_secret": request.client_secret.get_secret_value(),
                    "code": request.code.get_secret_value(),
                    "code_verifier": request.verifier.get_secret_value(),
                    "redirect_uri": request.callback,
                },
            )
        )
        try:
            response = _Token.model_validate_json(body)
        except ValidationError:
            raise GitHubSecretsUnavailable() from None
        if (
            not response.access_token.get_secret_value()
            or not response.refresh_token.get_secret_value()
        ):
            raise GitHubSecretsUnavailable()
        now = datetime.now(UTC)
        return Tokens(
            response.access_token,
            response.refresh_token,
            now + timedelta(seconds=response.expires_in),
            now + timedelta(seconds=response.refresh_token_expires_in),
        )

    async def _get(self, path: str, access: SecretStr, page: int | None = None) -> bytes:
        params = {"per_page": PAGE_SIZE, "page": page} if page is not None else None
        return await self._request(
            _HttpRequest(
                "GET",
                API_ORIGIN + path,
                headers={
                    "Accept": "application/vnd.github+json",
                    "X-GitHub-Api-Version": API_VERSION,
                    "Authorization": "Bearer " + access.get_secret_value(),
                },
                params=params,
            )
        )

    async def discover(self, access: SecretStr, app_id: int) -> Discovery:
        """Discover only active installations of the configured App and readable repos."""
        try:
            user = _User.model_validate_json(await self._get("/user", access))
            candidates: list[Candidate] = []
            for page in range(1, MAX_PAGES + 1):
                found = _Installations.model_validate_json(
                    await self._get("/user/installations", access, page)
                )
                _check_page(page, found.total_count, len(found.installations))
                candidates.extend(await self._installation_candidates(access, app_id, found))
                if page * PAGE_SIZE >= found.total_count:
                    return Discovery(user.id, user.login, tuple(candidates))
            raise GitHubSecretsUnavailable()
        except ValidationError:
            raise GitHubSecretsUnavailable() from None

    async def _installation_candidates(
        self, access: SecretStr, app_id: int, found: _Installations
    ) -> list[Candidate]:
        candidates: list[Candidate] = []
        for installation in found.installations:
            if installation.app_id == app_id and installation.suspended_at is None:
                candidates.extend(await self._repositories(access, installation.id))
        return candidates

    async def _repositories(self, access: SecretStr, installation: int) -> list[Candidate]:
        result: list[Candidate] = []
        for page in range(1, MAX_PAGES + 1):
            found = _Repositories.model_validate_json(
                await self._get(f"/user/installations/{installation}/repositories", access, page)
            )
            _check_page(page, found.total_count, len(found.repositories))
            result.extend(
                Candidate(installation, repo.id, repo.owner.login, repo.name)
                for repo in found.repositories
                if repo.permissions.pull
            )
            if page * PAGE_SIZE >= found.total_count:
                return result
        raise GitHubSecretsUnavailable()
