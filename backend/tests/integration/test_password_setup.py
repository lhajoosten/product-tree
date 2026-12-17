"""Password and authenticator enrollment against real account sessions."""

import asyncio
from base64 import b32decode
from hashlib import sha256
from pathlib import Path
from unittest.mock import patch

import pytest
from app.modules.identity import enrollment
from app.modules.identity.entities import PasswordMethod, PendingAuthenticator, VerifiedEmail
from app.modules.identity.secrets import now
from app.platform.config import settings
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.twofactor.totp import TOTP
from pydantic import SecretStr
from sqlalchemy import insert, select

from .browser import ORIGIN, _bootstrap, _clear_identity, _client, _sign_in
from .database import engine

PATH = "/api/accounts/me/password"


async def _unavailable() -> None:
    async with _client() as client:
        assert (await client.get(PATH)).status_code == 401
        _, account, _, _ = await _bootstrap(client)
        status = await client.get(PATH)
        assert status.status_code == 200
        assert status.headers["Cache-Control"] == "no-store"
        assert not status.json()["available"]
        assert (
            await client.post(
                PATH + "/setup", json={"expected_account_id": str(account), "version": None}
            )
        ).status_code == 503


BLOCKED = "this password is compromised"
PASSWORD = "private test phrase 9417!"


async def _enroll() -> str:
    async with _client() as client, _client() as other:
        key, account, _, _ = await _bootstrap(client)
        owner = {"expected_account_id": str(account)}
        start = {**owner, "version": None}
        assert (await client.post(PATH + "/setup", json=start)).status_code == 409
        async with engine.begin() as conn:
            await conn.execute(
                insert(VerifiedEmail).values(
                    account_id=account, address="a@example.org", verified_at=now()
                )
            )
        assert (await _sign_in(other, key)).status_code == 204
        response = await client.post(PATH + "/setup", json=start)
        assert response.status_code == 200, response.text
        setup = response.json()
        seed = b32decode(setup["secret"])
        async with engine.begin() as conn:
            encrypted = await conn.scalar(select(PendingAuthenticator.encrypted_seed))
            assert encrypted
            assert seed not in encrypted
            assert await conn.scalar(select(PasswordMethod.version)) is None
        code = TOTP(seed, 6, hashes.SHA1(), 30).generate(int(now().timestamp())).decode()
        proof = {**owner, "setup_id": setup["setup_id"], "code": code, "password": PASSWORD}
        confirm = PATH + "/confirm"
        assert (await other.post(confirm, json=proof)).status_code == 409
        bad = await client.post(confirm, json={**proof, "password": BLOCKED})
        assert bad.json()["code"] == "password_rejected"
        assert BLOCKED not in bad.text
        assert (await client.post(confirm, json=proof)).status_code == 204
        assert (await client.post(confirm, json=proof)).status_code == 409
        assert (await client.post(PATH + "/setup", json=start)).status_code == 409
        active = {**owner, "version": setup["setup_id"]}
        pending = (await client.post(PATH + "/setup", json=active)).json()
        cancel = {**owner, "setup_id": pending["setup_id"]}
        invalid = await client.post(confirm, json={**proof, **cancel, "code": "invalid"})
        assert invalid.status_code == 422
        assert PASSWORD not in invalid.text
        other_seed = b32decode(pending["secret"])
        generator = TOTP(other_seed, 6, hashes.SHA1(), 30)
        instant = int(now().timestamp())
        valid = {generator.generate(instant + i * 30).decode() for i in range(-2, 3)}
        wrong = next(f"{i:06d}" for i in range(10) if f"{i:06d}" not in valid)
        rejected = await client.post(confirm, json={**proof, **cancel, "code": wrong})
        assert rejected.json()["code"] == "authentication_failed"
        assert (await client.get(PATH)).json()["version"] == active["version"]
        assert (await client.post(PATH + "/cancel", json=cancel)).status_code == 204
        assert (await client.post(confirm, json={**proof, **cancel})).status_code == 409
        status = (await client.get(PATH)).json()
        assert status["version"] == active["version"]
        assert set(status) == {"account_id", "version", "available", "email"}
        keys = "/api/accounts/me/passkeys"
        identifier = (await client.get(keys)).json()["passkeys"][0]["id"]
        first, second = await asyncio.gather(
            client.post(PATH + "/remove", json=active),
            other.post(f"{keys}/{identifier}/revoke", json=owner),
        )
        assert sorted([first.status_code, second.status_code]) == [204, 409]
        assert bool((await client.get(keys)).json()["passkeys"]) != bool(
            (await client.get(PATH)).json()["version"]
        )
        return setup["secret"]


@pytest.mark.integration
def test_password_setup(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    """Passkey accounts remain usable when password enrollment is unavailable."""

    async def scenario() -> None:
        await _clear_identity()
        try:
            await _unavailable()
            await _clear_identity()
            path = tmp_path / "blocked"
            path.write_text(sha256(BLOCKED.encode()).hexdigest())
            with (
                patch.object(enrollment, "PASSWORD_LOGIN_READY", True),
                patch.object(settings, "authenticator_key", SecretStr("ab" * 32)),
                patch.object(settings, "password_blocklist", str(path)),
            ):
                secret = await _enroll()
                out, err = capsys.readouterr()
                for value in (PASSWORD, BLOCKED, secret):
                    assert value not in out + err
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(scenario())
