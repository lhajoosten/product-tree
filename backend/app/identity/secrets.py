"""Token generation and time policies for identity operations."""

from datetime import UTC, datetime, timedelta
from hashlib import sha256
from secrets import token_urlsafe

IDLE_LIMIT = timedelta(minutes=30)
SESSION_LIMIT = timedelta(hours=12)
FRESH_LIMIT = timedelta(minutes=5)
CEREMONY_LIMIT = timedelta(minutes=5)
RECOVERY_LIMIT = timedelta(minutes=15)
INVITE_LIMIT = timedelta(hours=24)
BOOTSTRAP_LIMIT = timedelta(minutes=15)


def now() -> datetime:
    """Return a timezone-aware timestamp for expiry checks."""
    return datetime.now(UTC)


def digest(value: str) -> bytes:
    """Store only a digest of high-entropy bearer tokens."""
    return sha256(value.encode()).digest()


def issue_secret() -> tuple[str, bytes]:
    """Return a bearer token and its persisted digest."""
    token = token_urlsafe(32)
    return token, digest(token)
