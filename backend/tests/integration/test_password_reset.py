"""Password reset preserves MFA, ownership and ordinary sign-in."""

import asyncio
from hashlib import sha256
from pathlib import Path
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import pytest
from app.modules.authn.entities import PasswordMethod, PasswordReset, RecoveryNotice
from app.modules.authn.methods.passwords import (
    hash_password,
    matches_password,
    open_seed,
    seal_seed,
)
from app.modules.authn.operator import _deliver_notices
from app.modules.authn.proofs.email_verification import issue_proof, redeem_proof
from app.modules.authn.proofs.password_reset import _issue
from app.modules.authn.secrets import now
from app.modules.identity.entities import VerifiedEmail
from app.platform.config import settings
from app.platform.database import transaction
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.twofactor.totp import TOTP
from pydantic import SecretStr
from sqlalchemy import insert, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .browser import COOKIE, ORIGIN, _bootstrap, _clear_identity, _client, _sign_in
from .database import engine

REQUEST = "/api/auth/password/reset/request"
RESET = "/api/auth/password/reset/confirm"
ADDRESS = "user@example.org"
NEW = "only for testing 9425"


async def _reset(send: AsyncMock) -> None:
    async with _client() as owner, _client() as browser:
        key, account, _, _ = await _bootstrap(owner)
        body = {"email": ADDRESS}
        unknown = await browser.post(REQUEST, json=body)
        assert unknown.status_code == 204
        async with engine.begin() as conn:
            await conn.execute(
                insert(VerifiedEmail).values(account_id=account, address=ADDRESS, verified_at=now())
            )
        assert (await browser.post(REQUEST, json=body)).status_code == 204
        send.assert_not_awaited()
        seed = b"12345678901234567890"
        version = uuid4()
        async with engine.begin() as conn:
            await conn.execute(
                insert(PasswordMethod).values(
                    account_id=account,
                    version=version,
                    password_hash=await hash_password("old sample password"),
                    encrypted_seed=seal_seed(account, version, seed),
                    last_step=-1,
                )
            )
        assert (await browser.post(REQUEST, json=body)).status_code == 204
        send.assert_awaited_once()
        assert send.await_args is not None
        link = send.await_args.args[1]
        assert link.startswith(ORIGIN + "/reset-password#")
        token = link.split("#")[1]
        assert (await browser.get(RESET)).status_code == 405
        assert (
            await browser.post(RESET, json={"token": token, "password": NEW})
        ).status_code == 422
        assert (await owner.get("/api/auth/session")).status_code == 200
        timestamp = now()
        previous = int(timestamp.timestamp()) // 30 - 1
        app = TOTP(seed, 6, hashes.SHA1(), 30)
        used = app.generate(previous * 30).decode()

        async def consume_during_hash(password: str, address: str) -> str:
            # A concurrent sign-in commits between the two account locks.
            async with engine.begin() as conn:
                await conn.execute(
                    update(PasswordMethod)
                    .where(PasswordMethod.account_id == account)
                    .values(last_step=previous)
                )
            return await hash_password(password)

        with (
            patch("app.modules.authn.proofs.password_reset.now", return_value=timestamp),
            patch(
                "app.modules.authn.proofs.password_reset.new_password",
                side_effect=consume_during_hash,
            ),
        ):
            assert (
                await browser.post(RESET, json={"token": token, "password": NEW, "code": used})
            ).status_code == 400
        assert (await owner.get("/api/auth/session")).status_code == 200
        code = app.generate(int(now().timestamp())).decode()
        proof = {"token": token, "password": NEW, "code": code}
        results = await asyncio.gather(
            browser.post(RESET, json=proof), browser.post(RESET, json=proof)
        )
        assert sorted(r.status_code for r in results) == [204, 400]
        assert browser.cookies.get(COOKIE) is None
        assert (await owner.get("/api/auth/session")).status_code == 401
        assert (await browser.post(RESET, json=proof)).status_code == 400
        async with AsyncSession(engine) as db:
            method = await db.get(PasswordMethod, account)
            assert method is not None
            assert await matches_password(NEW, method.password_hash)
            assert open_seed(account, method.version, method.encrypted_seed) == seed
            assert await db.scalar(select(RecoveryNotice.recipient)) == ADDRESS
        assert (await _sign_in(owner, key)).status_code == 204
        async with AsyncSession(engine) as db:
            with patch(
                "app.modules.authn.operator.send_password_notice", new_callable=AsyncMock
            ) as notify:
                await _deliver_notices(db)
                notify.assert_awaited_once_with(ADDRESS)
            stale = await _issue(db, ADDRESS)
            assert stale
            async with transaction(db):
                await issue_proof(db, account, "updated@example.org", "12345678")
            async with transaction(db):
                assert await redeem_proof(db, account, "12345678") is None
            assert await db.scalar(select(PasswordReset.digest)) is None
        assert (await browser.post(RESET, json={**proof, "token": stale})).status_code == 400


@pytest.mark.integration
def test_password_reset(tmp_path: Path) -> None:
    """Only a live reset link plus an unused authenticator code can reset once."""

    async def scenario() -> None:
        await _clear_identity()
        try:
            with patch("app.modules.authn.mail.send_reset_link", new_callable=AsyncMock) as send:
                await _reset(send)
        finally:
            await _clear_identity()
            await engine.dispose()

    path = tmp_path / "blocked"
    path.write_text(sha256(b"blocked").hexdigest())
    with (
        patch.object(settings, "auth_origin", ORIGIN),
        patch.object(settings, "authenticator_key", SecretStr("ab" * 32)),
        patch.object(settings, "password_blocklist", str(path)),
    ):
        asyncio.run(scenario())
