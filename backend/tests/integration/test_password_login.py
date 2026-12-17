"""Partial authentication never authorizes a protected request."""

import asyncio
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

import pytest
from app.modules.authn.entities import PasswordMethod, Session
from app.modules.authn.methods.passwords import hash_password, seal_seed
from app.modules.authn.secrets import now
from app.modules.identity.entities import Account, VerifiedEmail
from app.platform.config import settings
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.twofactor.totp import TOTP
from pydantic import SecretStr
from sqlalchemy import insert, update

from .browser import COOKIE, ORIGIN, _bootstrap, _clear_identity, _client
from .database import engine

PATH = "/api/auth/password"
START = PATH + "/start"
FINISH = PATH + "/verify"
LOGIN = {"email": "user@example.org", "password": "full sample password", "purpose": "sign_in"}


async def _login() -> None:
    async with _client() as owner, _client() as browser, _client() as stranger:
        _, account, _, old = await _bootstrap(owner)
        version = uuid4()
        seed = b"12345678901234567890"
        async with engine.begin() as conn:
            await conn.execute(
                insert(VerifiedEmail).values(
                    account_id=account, address=LOGIN["email"], verified_at=now()
                )
            )
            await conn.execute(
                insert(PasswordMethod).values(
                    account_id=account,
                    version=version,
                    password_hash=await hash_password(LOGIN["password"]),
                    encrypted_seed=seal_seed(account, version, seed),
                    last_step=-1,
                )
            )
        for bad in ({"email": "nobody@example.org"}, {"password": "wrong"}):
            result = await browser.post(START, json={**LOGIN, **bad})
            assert result.status_code == 400
            assert result.json()["code"] == "authentication_failed"
        start = await browser.post(START, json=LOGIN)
        assert start.status_code == 200
        assert browser.cookies.get(COOKIE) is None
        assert (await browser.get("/api/accounts/me/passkeys")).status_code == 401
        instant = now()
        generator = TOTP(seed, 6, hashes.SHA1(), 30)
        proof = {
            **start.json(),
            "purpose": "sign_in",
            "code": generator.generate(int(instant.timestamp())).decode(),
        }
        assert (await stranger.post(FINISH, json=proof)).status_code == 400
        assert (
            await browser.post(FINISH, json={**proof, "purpose": "reauthenticate"})
        ).status_code == 400
        assert (await browser.post(FINISH, json=proof)).status_code == 204
        assert (await browser.get("/api/accounts/me/passkeys")).status_code == 200
        assert (await browser.post(FINISH, json=proof)).status_code == 400
        async with engine.begin() as conn:
            await conn.execute(update(Session).values(verified_at=now() - timedelta(minutes=6)))
        step = await owner.post(START, json={**LOGIN, "purpose": "reauthenticate"})
        verify = {**proof, **step.json(), "purpose": "reauthenticate"}
        assert (await owner.post(FINISH, json=verify)).status_code == 400
        with patch(
            "app.modules.authn.methods.password_login.now",
            return_value=instant + timedelta(seconds=30),
        ):
            verify["code"] = generator.generate(int(instant.timestamp()) + 30).decode()
            assert (await owner.post(FINISH, json=verify)).status_code == 204
        assert owner.cookies.get(COOKIE) != old
        assert (await owner.get("/api/auth/session")).json()["freshly_verified"]
        challenge = (await stranger.post(START, json=LOGIN)).json()
        # A fresh step would work without these guards.
        valid_at = instant + timedelta(seconds=60)
        proof["code"] = generator.generate(int(valid_at.timestamp())).decode()
        with patch("app.modules.authn.methods.password_login.now", return_value=valid_at):
            stranger.cookies.set(COOKIE, "different")
            assert (await stranger.post(FINISH, json={**proof, **challenge})).status_code == 400
            stranger.cookies.delete(COOKIE)
            assert (await stranger.post(PATH + "/cancel", json=challenge)).status_code == 204
            assert (await stranger.post(FINISH, json={**proof, **challenge})).status_code == 400
            challenge = (await stranger.post(START, json=LOGIN)).json()
            for _ in range(5):
                assert (
                    await stranger.post(FINISH, json={**verify, **challenge, "purpose": "sign_in"})
                ).status_code == 400
            assert (await stranger.post(FINISH, json={**proof, **challenge})).status_code == 400
        challenge = (await stranger.post(START, json=LOGIN)).json()
        with patch(
            "app.modules.authn.methods.password_login.now",
            return_value=instant + timedelta(minutes=7),
        ):
            expired_code = generator.generate(int(instant.timestamp()) + 420).decode()
            assert (
                await stranger.post(FINISH, json={**proof, **challenge, "code": expired_code})
            ).status_code == 400
        async with engine.begin() as conn:
            await conn.execute(update(Account).values(disabled_at=now()))
        with patch("app.modules.authn.methods.password_login.now", return_value=valid_at):
            assert (await stranger.post(FINISH, json={**proof, **challenge})).status_code == 400


@pytest.mark.integration
def test_password_login() -> None:
    """Check password isolation, replay, session rotation, suspension and expiry."""

    async def scenario() -> None:
        await _clear_identity()
        try:
            await _login()
        finally:
            await _clear_identity()
            await engine.dispose()

    with (
        patch.object(settings, "auth_origin", ORIGIN),
        patch.object(settings, "authenticator_key", SecretStr("ab" * 32)),
    ):
        asyncio.run(scenario())
