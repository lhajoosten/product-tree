"""Interoperability and replay boundaries for paired credentials."""

import asyncio
from datetime import UTC, datetime

from app.modules.authn.methods.passwords import hash_password, matches_password, totp_step


def test_totp_window() -> None:
    """Use the final six digits from the RFC 6238 SHA-1 vector at 59 seconds."""
    key = b"12345678901234567890"
    timestamp = datetime.fromtimestamp(59, UTC)
    assert totp_step(key, "287082", timestamp) == 1
    assert totp_step(key, "287082", timestamp, last_step=1) is None
    assert totp_step(key, "287082", datetime.fromtimestamp(90, UTC)) is None
    assert totp_step(key, "287082", datetime.fromtimestamp(60, UTC)) == 1


def test_password_hash() -> None:
    """Keep distinct salts, normalized Unicode, and significant whitespace."""
    password = " a long café phrase "
    stored = asyncio.run(hash_password(password))
    assert stored.startswith("$argon2id$v=19$m=65536,t=3,p=1$")
    assert stored != asyncio.run(hash_password(password))
    assert asyncio.run(matches_password(" a long cafe\u0301 phrase ", stored))
    assert not asyncio.run(matches_password(password.strip(), stored))
