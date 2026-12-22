"""Dedicated, versioned encryption for unwired GitHub authorization data."""

from dataclasses import dataclass, field
from secrets import compare_digest, token_bytes
from uuid import UUID

from app.platform.config import settings
from app.platform.exceptions import DependencyException
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


class GitHubSecretsUnavailable(DependencyException):
    """Missing, changed or invalid secret configuration or protected data."""

    code = "github_secrets_unavailable"
    message = "GitHub authorization is unavailable."


@dataclass(frozen=True)
class Key:
    """Current dedicated key; never include key material in representations."""

    identifier: str
    material: bytes = field(repr=False)


def configured_key() -> Key:
    """Require a dedicated, versioned 256-bit key outside the database."""
    secret = settings.github_credential_key
    identifier = settings.github_credential_key_id
    if secret is None or identifier is None:
        raise GitHubSecretsUnavailable()
    try:
        material = bytes.fromhex(secret.get_secret_value())
    except ValueError:
        raise GitHubSecretsUnavailable() from None
    if len(material) != 32:
        raise GitHubSecretsUnavailable()
    authenticator = settings.authenticator_key
    if authenticator is not None:
        try:
            existing = bytes.fromhex(authenticator.get_secret_value())
        except ValueError:
            raise GitHubSecretsUnavailable() from None
        if compare_digest(material, existing):
            raise GitHubSecretsUnavailable()
    return Key(identifier, material)


def configured_app() -> tuple[int, str]:
    """Require all dedicated App settings without exposing its client secret."""
    app_id = settings.github_app_id
    client_id = settings.github_client_id
    secret = settings.github_client_secret
    if app_id is None or client_id is None or secret is None or not secret.get_secret_value():
        raise GitHubSecretsUnavailable()
    configured_key()
    return app_id, client_id


@dataclass(frozen=True)
class ProtectionScope:
    """Purpose and immutable identifiers authenticated with protected material."""

    purpose: bytes
    identifiers: tuple[UUID, ...]
    extra: bytes = b""

    def associated_data(self) -> bytes:
        """Encode fixed-size identifiers and caller-owned contextual data."""
        return (
            self.purpose + b"\0" + b"".join(value.bytes for value in self.identifiers) + self.extra
        )


def seal(key: Key, scope: ProtectionScope, plaintext: bytes) -> bytes:
    """Use a fresh nonce and bind ciphertext to its purpose and immutable scope."""
    nonce = token_bytes(12)
    return nonce + AESGCM(key.material).encrypt(nonce, plaintext, scope.associated_data())


def unseal(key: Key, key_id: str, scope: ProtectionScope, ciphertext: bytes) -> bytes:
    """Fail closed on key mismatch, corruption or movement to another scope."""
    if key.identifier != key_id or len(ciphertext) < 28:
        raise GitHubSecretsUnavailable()
    try:
        return AESGCM(key.material).decrypt(
            ciphertext[:12], ciphertext[12:], scope.associated_data()
        )
    except InvalidTag, ValueError:
        raise GitHubSecretsUnavailable() from None
