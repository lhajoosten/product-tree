"""Refresh HTTP boundary using only an in-process transport."""

import asyncio
from unittest.mock import patch

import httpx
import pytest
from app.modules.products.tree.github_refresh import RefreshAdapter
from app.platform.config import settings
from pydantic import SecretStr


@pytest.mark.parametrize(
    ("status", "payload", "expected"),
    [
        (400, {"error": "bad_refresh_token"}, "rejected"),
        (200, {"error": "invalid_grant"}, "rejected"),
        (400, {"error": "incorrect_client_credentials"}, "unknown"),
        (503, {"error": "invalid_grant"}, "unknown"),
        (200, {"access_token": "sensitive"}, "unknown"),
        (429, {}, "rate_limited"),
        (
            400,
            {
                "access_token": "a",
                "token_type": "bearer",
                "expires_in": 60,
                "refresh_token": "b",
                "refresh_token_expires_in": 60,
            },
            "unknown",
        ),
    ],
)
def test_refresh_response_classification(
    status: int, payload: dict[str, object], expected: str
) -> None:
    """Only a valid successful response can produce a replacement token pair."""

    async def run() -> None:
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(lambda request: httpx.Response(status, json=payload))
        ) as client:
            result = await RefreshAdapter(client).exchange(SecretStr("synthetic-refresh"))
            assert result.outcome == expected
            assert result.tokens is None
            assert "sensitive" not in repr(result)

    with patch.multiple(
        settings,
        github_app_id=11,
        github_client_id="client",
        github_client_secret=SecretStr("secret"),
        github_credential_key_id="id",
        github_credential_key=SecretStr("ab" * 32),
        authenticator_key=SecretStr("cd" * 32),
    ):
        asyncio.run(run())


def test_forbidden_rate_limit_headers_are_temporary() -> None:
    """GitHub's explicit remaining-zero response is not treated as a revocation."""

    async def run() -> None:
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(
                lambda request: httpx.Response(403, headers={"x-ratelimit-remaining": "0"})
            )
        ) as client:
            result = await RefreshAdapter(client).exchange(SecretStr("synthetic-refresh"))
            assert result.outcome == "rate_limited"

    with patch.multiple(
        settings,
        github_app_id=11,
        github_client_id="client",
        github_client_secret=SecretStr("secret"),
        github_credential_key_id="id",
        github_credential_key=SecretStr("ab" * 32),
        authenticator_key=SecretStr("cd" * 32),
    ):
        asyncio.run(run())
