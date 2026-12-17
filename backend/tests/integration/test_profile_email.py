"""Private email ownership, expiry and competing claims in PostgreSQL."""

import asyncio
from datetime import timedelta
from unittest.mock import patch
from uuid import UUID, uuid4

import pytest
from app.modules.authn.entities import Grant, PendingEmail, RecoveryNotice, Session
from app.modules.authn.exceptions import EmailDeliveryFailed
from app.modules.authn.operator import _deliver_notices
from app.modules.authn.proofs.email_verification import issue_proof, redeem_proof
from app.modules.authn.proofs.grants import issue_recovery
from app.modules.authn.public import AuthenticationFailed
from app.modules.authn.secrets import now
from app.modules.identity.entities import Account, VerifiedEmail
from app.modules.identity.public import EmailUnavailable
from app.platform.config import settings
from app.platform.database import transaction
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .browser import ORIGIN, _bootstrap, _clear_identity, _client
from .database import engine


async def _claim(account_id: UUID, code: str) -> None:
    async with AsyncSession(engine) as db, transaction(db):
        failure = await redeem_proof(db, account_id, code)
    if failure:
        raise failure


async def _compete() -> None:
    first, second = uuid4(), uuid4()
    address = "shared@example.org"
    async with AsyncSession(engine) as db, transaction(db):
        db.add_all([Account(id=first, name="First"), Account(id=second, name="Second")])
        await db.flush()
        original = "00000000"
        await issue_proof(db, first, "original@example.org", original)
    await _claim(first, original)
    with pytest.raises(AuthenticationFailed):
        await _claim(first, original)
    async with AsyncSession(engine) as db, transaction(db):
        expired = "00000001"
        await issue_proof(db, first, address, expired)
        await db.flush()
        await db.execute(update(PendingEmail).values(expires_at=now() - timedelta(seconds=1)))
    with pytest.raises(AuthenticationFailed):
        await _claim(first, expired)
    async with AsyncSession(engine) as db, transaction(db):
        replaced = "00000002"
        await issue_proof(db, first, address, replaced)
        one = "00000003"
        await issue_proof(db, first, address, one)
        two = "00000004"
        await issue_proof(db, second, address, two)
    with pytest.raises(AuthenticationFailed):
        await _claim(first, replaced)
    with pytest.raises(AuthenticationFailed):
        await _claim(second, one)
    results = await asyncio.gather(_claim(first, one), _claim(second, two), return_exceptions=True)
    async with AsyncSession(engine) as db, transaction(db):
        rows = (await db.scalars(select(VerifiedEmail))).all()
        verified = {row.account_id: row.address for row in rows}
    if isinstance(results[0], EmailUnavailable):
        assert results[1] is None
        assert verified == {first: "original@example.org", second: address}
    else:
        assert results[0] is None
        assert isinstance(results[1], EmailUnavailable)
        assert verified == {first: address}


@pytest.mark.integration
def test_email_ownership() -> None:
    """Only one account wins, with no loss of the losing account's address."""

    async def scenario() -> None:
        await _clear_identity()
        try:
            await _compete()
        finally:
            await _clear_identity()
            await engine.dispose()

    asyncio.run(scenario())


async def _flow() -> None:
    path = "/api/accounts/me/email"
    sent: list[str] = []

    async def deliver(address: str, code: str) -> None:
        if address == "failure@example.org":
            raise EmailDeliveryFailed()
        sent.append(code)

    async with _client() as client:
        _, account, workspace, _ = await _bootstrap(client)
        owner = {"expected_account_id": str(account)}
        original = "Me@example.org"
        replacement = "new@example.org"

        async def send(address: str, status: int = 204) -> None:
            result = await client.post(path + "/request", json={**owner, "email": address})
            assert result.status_code == status, result.text
            assert address not in result.text

        async def confirm(code: str, status: int = 204) -> None:
            result = await client.post(path + "/confirm", json={**owner, "code": code})
            assert result.status_code == status, result.text
            assert code not in result.text

        async def check(verified: str | None, pending: str | None) -> None:
            response = await client.get(path)
            assert response.headers["Cache-Control"] == "no-store"
            assert response.json() == {
                "account_id": str(account),
                "verified": verified,
                "pending": pending,
            }

        await check(None, None)
        async with AsyncSession(engine) as db, transaction(db):
            await issue_recovery(db, account, "fallback@example.org")
        wrong = await client.post(
            path + "/request", json={"expected_account_id": str(uuid4()), "email": original}
        )
        assert wrong.status_code == 409
        with patch("app.modules.authn.proofs.email_verification.send_verification", deliver):
            await send("Me@EXAMPLE.ORG")
            await check(None, original)
            await send("failure@example.org", 503)
            await check(None, original)
            await confirm(sent[0])
            await check(original, None)
            async with AsyncSession(engine) as db, transaction(db):
                assert await db.scalar(select(Grant)) is None
                await issue_recovery(db, account, original)
            await send(replacement)
            await check(original, replacement)
            await send(replacement, 429)
            assert len(sent) == 2
            with pytest.raises(AuthenticationFailed):
                async with AsyncSession(engine) as db, transaction(db):
                    await issue_recovery(db, account, replacement)
            await confirm(sent[1])
            await check(replacement, None)
            async with AsyncSession(engine) as db, transaction(db):
                assert await db.scalar(select(Grant)) is None
                assert (
                    await db.scalar(
                        select(RecoveryNotice.recipient).where(RecoveryNotice.email_changed)
                    )
                    == original
                )
                await issue_recovery(db, account, replacement)
                await db.execute(update(Session).values(verified_at=now() - timedelta(minutes=6)))
            async with AsyncSession(engine) as db:
                with patch("app.modules.authn.operator.send_change_notice") as notify:
                    notify.side_effect = EmailDeliveryFailed()
                    with pytest.raises(EmailDeliveryFailed):
                        await _deliver_notices(db)
                    notify.reset_mock(side_effect=True)
                    await _deliver_notices(db)
                    await _deliver_notices(db)
                    notify.assert_awaited_once_with(original)
            await send(original, 403)
            await confirm(sent[1], 403)
        for url in ("/api/auth/session", f"/api/workspaces/{workspace}/members"):
            response = await client.get(url)
            assert response.status_code == 200
            assert replacement not in response.text


@pytest.mark.integration
def test_profile_email_flow(capsys: pytest.CaptureFixture[str]) -> None:
    """Operator recovery follows confirmed ownership, including first verification."""

    async def scenario() -> None:
        await _clear_identity()
        try:
            await _flow()
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(scenario())
    assert "@example.org" not in capsys.readouterr().out


async def _limit_flow() -> None:
    path = "/api/accounts/me/email"
    async with _client() as client:
        _, account, _, _ = await _bootstrap(client)
        owner = {"expected_account_id": str(account)}
        body = {**owner, "email": "owner@example.org"}

        async def submit(code: str) -> int:
            response = await client.post(path + "/confirm", json={**owner, "code": code})
            assert code not in response.text
            return response.status_code

        before = now()
        with (
            patch("app.modules.authn.proofs.email_verification.send_verification") as deliver,
            patch(
                "app.modules.authn.proofs.email_verification.randbelow",
                side_effect=[1234, 1234, 5678],
            ),
        ):
            assert (await client.post(path + "/request", json=body)).status_code == 204
            deliver.assert_awaited_once_with(body["email"], "00001234")
            async with AsyncSession(engine) as db, transaction(db):
                pending = await db.get(PendingEmail, account)
                assert pending is not None
                assert (
                    before + timedelta(minutes=10)
                    <= pending.expires_at
                    <= now() + timedelta(minutes=10)
                )
                assert pending.failed_attempts == 0
            attempts = await asyncio.gather(*(submit("87654321") for _ in range(6)))
            assert sorted(attempts) == [400] * 4 + [429] * 2
            assert await submit("00001234") == 429
            async with AsyncSession(engine) as db, transaction(db):
                pending = await db.get(PendingEmail, account)
                assert pending is not None
                assert pending.failed_attempts == 5
                assert await db.get(VerifiedEmail, account) is None
            assert (await client.post(path + "/request", json=body)).status_code == 204
            deliver.assert_awaited_with(body["email"], "00005678")
            assert await submit("00001234") == 400
            for _ in range(3):
                assert await submit("87654321") == 400
            assert await submit("00005678") == 204
            assert await submit("00005678") == 400


@pytest.mark.integration
def test_profile_guess_limit(capsys: pytest.CaptureFixture[str]) -> None:
    """Concurrent failures persist, and only a new proof restores five tries."""

    async def scenario() -> None:
        await _clear_identity()
        try:
            await _limit_flow()
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(scenario())
    output = "".join(capsys.readouterr())
    assert "00001234" not in output
    assert "00005678" not in output
