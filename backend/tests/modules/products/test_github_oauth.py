"""OAuth boundary tests use only an in-process HTTP transport."""

import asyncio
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from app.modules.products.tree.github_oauth import (
    Candidate,
    ExchangeRequest,
    GitHubOAuth,
    authorization_url,
)
from app.modules.products.tree.github_secrets import GitHubSecretsUnavailable
from pydantic import SecretStr


def test_exchange_and_discovery_filter_installations() -> None:
    """Only accessible repositories on the configured active App are candidates."""
    requests: list[httpx.Request] = []

    def respond(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.path.endswith("access_token"):
            return httpx.Response(
                200,
                json={
                    "access_token": "sample-access",
                    "token_type": "bearer",
                    "expires_in": 3600,
                    "refresh_token": "sample-refresh",
                    "refresh_token_expires_in": 7200,
                },
            )
        if request.url.path == "/user":
            return httpx.Response(200, json={"id": 7, "login": "person"})
        if request.url.path == "/user/installations":
            return httpx.Response(
                200,
                json={
                    "total_count": 3,
                    "installations": [
                        {"id": 1, "app_id": 11, "suspended_at": None},
                        {"id": 2, "app_id": 12, "suspended_at": None},
                        {"id": 3, "app_id": 11, "suspended_at": "2024-01-01"},
                    ],
                },
            )
        assert request.url.path == "/user/installations/1/repositories"
        return httpx.Response(
            200,
            json={
                "total_count": 2,
                "repositories": [
                    {
                        "id": 10,
                        "name": "tree",
                        "owner": {"login": "org"},
                        "permissions": {"pull": True},
                    },
                    {
                        "id": 20,
                        "name": "private",
                        "owner": {"login": "org"},
                        "permissions": {"pull": False},
                    },
                ],
            },
        )

    async def run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            service = GitHubOAuth(client)
            tokens = await service.exchange(
                ExchangeRequest(
                    "client",
                    SecretStr("secret"),
                    SecretStr("code"),
                    SecretStr("verifier"),
                    "https://example.test/callback",
                ),
            )
            result = await service.discover(tokens.access, 11)
        assert result.user_id == 7
        assert result.candidates == (Candidate(1, 10, "org", "tree"),)
        assert "sample-access" not in repr(tokens)
        assert parse_qs(requests[0].content.decode())["code_verifier"] == ["verifier"]
        assert all(
            request.headers.get("x-github-api-version") == "2022-11-28" for request in requests[1:]
        )
        url = authorization_url(
            "client", "https://example.test/callback", SecretStr("state"), "challenge"
        )
        assert parse_qs(urlsplit(url).query)["code_challenge_method"] == ["S256"]

    asyncio.run(run())


@pytest.mark.parametrize(("status", "payload"), [(500, {}), (200, {"access_token": "oops"})])
def test_exchange_rejects_invalid_response(status: int, payload: dict[str, str]) -> None:
    """Provider errors and incomplete token responses do not leak their body."""

    async def run() -> None:
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(lambda request: httpx.Response(status, json=payload))
        ) as client:
            with pytest.raises(GitHubSecretsUnavailable) as error:
                await GitHubOAuth(client).exchange(
                    ExchangeRequest(
                        "client",
                        SecretStr("secret"),
                        SecretStr("code"),
                        SecretStr("verifier"),
                        "https://example.test/callback",
                    ),
                )
            assert "oops" not in str(error.value)

    asyncio.run(run())


def test_discovery_rejects_incomplete_provider_page() -> None:
    """A truncated page cannot be treated as complete access evidence."""

    def respond(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/user":
            return httpx.Response(200, json={"id": 7, "login": "person"})
        return httpx.Response(200, json={"total_count": 1, "installations": []})

    async def run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            with pytest.raises(GitHubSecretsUnavailable):
                await GitHubOAuth(client).discover(SecretStr("sample-access"), 11)

    asyncio.run(run())
