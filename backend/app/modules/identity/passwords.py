"""Bound the cost of password hashing and validate single-use authenticator steps."""

from datetime import datetime
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
from secrets import compare_digest, token_bytes
from unicodedata import normalize
from uuid import UUID

from anyio import CapacityLimiter, to_thread
from app.modules.identity.exceptions import AuthenticationUnavailable, PasswordRejected
from app.platform.config import settings
from cryptography.exceptions import InvalidKey, InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id
from cryptography.hazmat.primitives.twofactor.totp import TOTP

# Two 64 MiB jobs per API process. Keep expensive work off the event loop.
_HASH_JOBS = CapacityLimiter(2)


def password_bytes(password: str) -> bytes:
    """Use one representation for blocklist comparisons, hashing and verification."""
    return normalize("NFC", password).encode()


def _derive(value: bytes) -> str:
    return Argon2id(
        salt=token_bytes(16), length=32, iterations=3, lanes=1, memory_cost=65536
    ).derive_phc_encoded(value)


async def hash_password(password: str) -> str:
    """Store salt and Argon2 parameters in the PHC string."""
    return await to_thread.run_sync(_derive, password_bytes(password), limiter=_HASH_JOBS)


async def matches_password(password: str, stored: str) -> bool:
    """Check a submitted password against the stored parameters."""
    try:
        await to_thread.run_sync(
            Argon2id.verify_phc_encoded, password_bytes(password), stored, limiter=_HASH_JOBS
        )
    except InvalidKey:
        return False
    return True


def totp_step(seed: bytes, code: str, timestamp: datetime, *, last_step: int = -1) -> int | None:
    """Allow one adjacent 30-second step for clock drift, never a consumed step."""
    current = int(timestamp.timestamp()) // 30
    authenticator = TOTP(seed, 6, hashes.SHA1(), 30)
    for step in (current, current - 1, current + 1):
        if step > last_step and compare_digest(authenticator.generate(step * 30), code.encode()):
            return step
    return None


def encryption_key() -> bytes:
    """Keep the dedicated AES key outside the database."""
    secret = settings.authenticator_key
    if secret is None:
        raise AuthenticationUnavailable()
    try:
        key = bytes.fromhex(secret.get_secret_value())
    except ValueError as exc:
        raise AuthenticationUnavailable() from exc
    if len(key) != 32:
        raise AuthenticationUnavailable()
    return key


def seal_seed(account: UUID, version: UUID, seed: bytes) -> bytes:
    """Bind the encrypted value to this account and generation."""
    nonce = token_bytes(12)
    return nonce + AESGCM(encryption_key()).encrypt(nonce, seed, account.bytes + version.bytes)


def open_seed(account: UUID, version: UUID, value: bytes) -> bytes:
    """Fail closed on an invalid key, modified ciphertext or swapped row."""
    try:
        return AESGCM(encryption_key()).decrypt(
            value[:12], value[12:], account.bytes + version.bytes
        )
    except (InvalidTag, ValueError) as exc:
        raise AuthenticationUnavailable() from exc


@lru_cache(maxsize=1)
def _load_blocklist(path: str) -> frozenset[bytes]:
    try:
        with Path(path).open(encoding="ascii") as source:
            hashes = frozenset(bytes.fromhex(line.strip()) for line in source if line.strip())
    except (OSError, ValueError) as exc:
        raise AuthenticationUnavailable() from exc
    if not hashes or any(len(value) != 32 for value in hashes):
        raise AuthenticationUnavailable()
    return hashes


async def blocklist() -> frozenset[bytes]:
    """Load a local snapshot once per worker. Restart workers after replacing it."""
    if not settings.password_blocklist:
        raise AuthenticationUnavailable()
    return await to_thread.run_sync(_load_blocklist, settings.password_blocklist)


async def new_password(password: str, address: str) -> str:
    """Require a long NFC password and check it locally before hashing."""
    value = normalize("NFC", password)
    if (
        len(value) < 15
        or not value.strip()
        or value.casefold() == address.casefold()
        or sha256(value.encode()).digest() in await blocklist()
    ):
        raise PasswordRejected()
    return await hash_password(value)
