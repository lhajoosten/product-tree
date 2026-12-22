"""Protected material fails closed for changed scope, key and ciphertext."""

from uuid import uuid4

import pytest
from app.modules.products.tree.github_secrets import (
    GitHubSecretsUnavailable,
    Key,
    ProtectionScope,
    configured_key,
    seal,
    unseal,
)
from app.platform.config import settings
from pydantic import SecretStr


def test_encryption_binds_scope_and_purpose() -> None:
    """Independent ciphertexts cannot be moved between scopes or purposes."""
    key = Key("key-1", bytes(range(32)))
    scope = (uuid4(), uuid4(), uuid4())

    first = seal(key, ProtectionScope(b"access", scope), b"synthetic-access")
    second = seal(key, ProtectionScope(b"refresh", scope), b"synthetic-refresh")

    assert first[:12] != second[:12]
    assert unseal(key, "key-1", ProtectionScope(b"access", scope), first) == b"synthetic-access"
    with pytest.raises(GitHubSecretsUnavailable):
        unseal(key, "key-1", ProtectionScope(b"refresh", scope), first)
    with pytest.raises(GitHubSecretsUnavailable):
        unseal(key, "key-1", ProtectionScope(b"access", (uuid4(), *scope[1:])), first)
    with pytest.raises(GitHubSecretsUnavailable):
        unseal(key, "other-key", ProtectionScope(b"access", scope), first)
    with pytest.raises(GitHubSecretsUnavailable):
        unseal(key, "key-1", ProtectionScope(b"access", scope), first[:-1] + bytes([first[-1] ^ 1]))


def test_unconfigured_or_reused_key_fails_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    """GitHub material requires its own configured key and key ID."""
    monkeypatch.setattr(settings, "github_credential_key_id", None)
    monkeypatch.setattr(settings, "github_credential_key", None)

    with pytest.raises(GitHubSecretsUnavailable):
        configured_key()

    monkeypatch.setattr(settings, "github_credential_key_id", "v1")
    monkeypatch.setattr(settings, "github_credential_key", SecretStr("ab" * 32))
    monkeypatch.setattr(settings, "authenticator_key", SecretStr("ab" * 32))
    with pytest.raises(GitHubSecretsUnavailable):
        configured_key()
