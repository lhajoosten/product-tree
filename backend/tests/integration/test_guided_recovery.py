"""Proof of mailbox plus an unused code only permits replacement."""

import asyncio
from datetime import timedelta
from unittest.mock import AsyncMock, patch

import pytest
from app.modules.authn.entities import Grant, RecoveryCode, RecoveryNotice
from app.modules.authn.secrets import now
from app.modules.identity.entities import VerifiedEmail
from app.platform.config import settings
from sqlalchemy import func, insert, select

from .browser import (
    COOKIE,
    ORIGIN,
    Authenticator,
    _bootstrap,
    _clear_identity,
    _client,
    _sign_in,
    _start,
)
from .database import engine

PATH = "/api/auth/recovery"
EMAIL = "owner@example.org"


async def _recover(send: AsyncMock) -> None:
    async with _client() as owner, _client() as browser:
        old, account, workspace, _ = await _bootstrap(owner)
        request = PATH + "/request"
        assert (await browser.post(request, json={"email": EMAIL})).status_code == 204
        send.assert_not_awaited()
        async with engine.begin() as conn:
            await conn.execute(
                insert(VerifiedEmail).values(account_id=account, address=EMAIL, verified_at=now())
            )
        original = (
            await owner.post(
                "/api/accounts/me/recovery-codes",
                json={"expected_account_id": str(account), "generation": None},
            )
        ).json()
        assert (await browser.post(request, json={"email": EMAIL})).status_code == 204
        send.assert_awaited_once()
        assert send.await_args is not None
        link = send.await_args.args[1]
        assert link.startswith(ORIGIN + "/recover#")
        redeem = PATH + "/redeem"
        codes = (
            await owner.post(
                "/api/accounts/me/recovery-codes",
                json={"expected_account_id": str(account), "generation": original["generation"]},
            )
        ).json()["codes"]
        stale = {"token": link.split("#")[1], "code": codes[0]}
        assert (await browser.post(redeem, json=stale)).status_code == 400
        assert (await browser.post(request, json={"email": EMAIL})).status_code == 204
        assert send.await_count == 2
        proof = {"token": send.await_args_list[-1].args[1].split("#")[1], "code": codes[0]}
        assert (
            await browser.post(redeem, json={**proof, "code": "ZZZZZZZZ" * 4})
        ).status_code == 400
        with patch(
            "app.modules.authn.proofs.guided_recovery.now",
            return_value=now() + timedelta(minutes=16),
        ):
            assert (await browser.post(redeem, json=proof)).status_code == 400
        results = await asyncio.gather(
            browser.post(redeem, json=proof), browser.post(redeem, json=proof)
        )
        assert sorted(r.status_code for r in results) == [200, 400]
        grant = next(r.json() for r in results if r.status_code == 200)
        assert browser.cookies.get(COOKIE) is None
        assert (await browser.get(f"/api/workspaces/{workspace}")).status_code == 401
        start = {**grant, "purpose": "recovery"}
        # Abandon one prompt. No working access changes before attestation.
        await _start(browser, "registration", start)
        assert (await owner.get("/api/auth/session")).status_code == 200
        attempts = [await _start(browser, "registration", start) for _ in range(2)]
        keys = [Authenticator(), Authenticator()]
        replies = await asyncio.gather(
            *(
                browser.post(
                    PATH + "/verify",
                    json={"ceremony_id": identifier, "credential_json": key.attestation(options)},
                )
                for (identifier, options), key in zip(attempts, keys, strict=True)
            )
        )
        assert sorted(r.status_code for r in replies) == [200, 400]
        winner = next(i for i, r in enumerate(replies) if r.status_code == 200)
        fresh = replies[winner].json()["codes"]
        assert len(fresh) == 10
        assert set(fresh).isdisjoint(codes)
        assert (await owner.get("/api/auth/session")).status_code == 401
        assert (await browser.get("/api/auth/session")).status_code == 401
        assert (await _sign_in(browser, old)).status_code == 400
        assert (await _sign_in(browser, keys[winner])).status_code == 204
        assert (await browser.get(f"/api/workspaces/{workspace}")).status_code == 200
        async with engine.begin() as conn:
            assert await conn.scalar(select(func.count()).select_from(RecoveryCode)) == 10
            assert await conn.scalar(select(func.count()).select_from(Grant)) == 0
            assert await conn.scalar(select(RecoveryNotice.recipient)) == EMAIL


@pytest.mark.integration
def test_guided_recovery() -> None:
    """Competing attempts can authorize only one replacement, never a full session."""

    async def scenario() -> None:
        await _clear_identity()
        try:
            with patch("app.modules.authn.mail.send_recovery_link", new_callable=AsyncMock) as send:
                await _recover(send)
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(scenario())
