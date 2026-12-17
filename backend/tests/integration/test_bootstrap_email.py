"""One private setup opportunity across processes, restarts and operator reissue."""

import asyncio
from collections.abc import Awaitable, Callable
from contextlib import redirect_stdout
from datetime import timedelta
from io import StringIO
from unittest.mock import AsyncMock, patch
from uuid import UUID

import pytest
from app.main import app
from app.modules.authn.entities import BootstrapState, Grant
from app.modules.authn.exceptions import EmailDeliveryFailed
from app.modules.authn.operator import _execute, _parser
from app.modules.authn.proofs.grants import deactivate
from app.modules.authn.secrets import now
from app.modules.identity.entities import Account, VerifiedEmail
from app.modules.identity.public import IdentityConflict
from app.modules.workspaces.entities import Workspace
from app.platform.config import settings
from app.platform.database import transaction
from httpx import AsyncClient
from sqlalchemy import select

from .browser import ORIGIN, Authenticator, _clear_identity, _client, _sign_in, _start
from .database import database, engine

EMAIL = "owner@example.org"
PATH = "/api/auth/setup"


async def _start_worker() -> None:
    async with app.router.lifespan_context(app):
        pass


async def _reissue() -> str:
    out = StringIO()
    with redirect_stdout(out):
        await _execute(_parser("operator").parse_args(["bootstrap"]))
    link = out.getvalue().strip()
    assert link.startswith(ORIGIN + "/enroll#setup=")
    return link.split("#setup=")[1]


async def _verified(browser: AsyncClient, send: AsyncMock, ref: dict[str, str]) -> None:
    assert (await browser.post(PATH + "/email", json={**ref, "email": EMAIL})).status_code == 204
    assert send.await_args
    address, code = send.await_args.args
    assert address == EMAIL
    assert len(code) == 8
    assert (await browser.post(PATH + "/confirm", json={**ref, "code": code})).status_code == 204
    assert (await browser.post(PATH + "/status")).json()["phase"] == "name"


async def _complete(send: AsyncMock) -> None:
    token = await _reissue()
    await asyncio.gather(_start_worker(), _start_worker())
    send.assert_not_awaited()
    async with _client() as browser, _client() as stranger:
        assert (await browser.post(PATH + "/start", json={"token": "x" * 43})).status_code == 400
        assert (
            await browser.post(
                "/api/auth/registration/options", json={"token": token, "name": "Other"}
            )
        ).status_code == 400
        state = (await browser.post(PATH + "/start", json={"token": token, "name": "First"})).json()
        assert state["phase"] == "email"
        assert state["first_owner"]
        ref = {"id": state["id"]}
        assert (await browser.post(PATH + "/passkey/options", json=ref)).status_code == 400
        details = {**ref, "name": "First", "workspace_name": "Cedar"}
        assert (await browser.post(PATH + "/name", json=details)).status_code == 400
        assert (await stranger.post(PATH + "/start", json={"token": token})).status_code == 400
        await _verified(browser, send, ref)
        assert (await browser.post(PATH + "/passkey/options", json=ref)).status_code == 400
        assert (await stranger.post(PATH + "/name", json=details)).status_code == 400
        assert (await browser.post(PATH + "/name", json=details)).status_code == 204
        assert (await browser.post(PATH + "/status")).json()["workspace"] == "Cedar"
        key = Authenticator()
        ceremony, options = await _start(browser, "setup/passkey", ref)
        proof = {**ref, "ceremony_id": ceremony, "credential_json": key.attestation(options)}
        results = await asyncio.gather(
            *(browser.post(PATH + "/passkey/verify", json=proof) for _ in range(2))
        )
        assert sorted(r.status_code for r in results) == [200, 400]
        assert (await browser.get("/api/auth/session")).status_code == 401
        assert (await _sign_in(browser, key)).status_code == 204
        session = (await browser.get("/api/auth/session")).json()
        assert [w["role"] for w in session["workspaces"]] == ["owner"]
        async with database.sessions() as db, transaction(db):
            assert (await db.scalars(select(Workspace.name))).all() == ["Cedar"]
            assert (await db.scalars(select(Account.name))).all() == ["First"]
            assert await db.scalar(select(VerifiedEmail.address)) == EMAIL
            assert await db.get(BootstrapState, True) is not None
            await deactivate(db, UUID(session["account"]["id"]))
        await _start_worker()
        with pytest.raises(IdentityConflict):
            await _reissue()
        send.assert_awaited_once()


async def _retry(send: AsyncMock) -> None:
    token = await _reissue()
    async with _client() as browser, _client() as other:
        results = await asyncio.gather(
            *(client.post(PATH + "/start", json={"token": token}) for client in (browser, other))
        )
        assert sorted(r.status_code for r in results) == [200, 400]
        client, response = next(
            (c, r) for c, r in zip((browser, other), results, strict=True) if r.status_code == 200
        )
        ref = {"id": response.json()["id"]}
        send.side_effect = EmailDeliveryFailed()
        failure = await client.post(PATH + "/email", json={**ref, "email": EMAIL})
        assert failure.is_server_error
        assert send.await_args
        assert (
            await client.post(PATH + "/confirm", json={**ref, "code": send.await_args.args[1]})
        ).status_code == 400
        send.side_effect = None
        await _verified(client, send, ref)
        fresh = await _reissue()
        assert fresh != token
        assert (await client.post(PATH + "/status")).json() is None
        assert (await client.post(PATH + "/start", json={"token": token})).status_code == 400
        assert (await client.post(PATH + "/start", json={"token": fresh})).status_code == 200
        with patch(
            "app.modules.authn.proofs.grants.now", return_value=now() + timedelta(minutes=59)
        ):
            assert (await client.post(PATH + "/status")).json()["phase"] == "email"
        with patch("app.modules.authn.proofs.grants.now", return_value=now() + timedelta(hours=1)):
            assert (await client.post(PATH + "/status")).json() is None


async def _compete(send: AsyncMock) -> None:
    token = await _reissue()
    async with _client() as browser:
        state = (await browser.post(PATH + "/start", json={"token": token})).json()
        ref = {"id": state["id"]}
        await _verified(browser, send, ref)
        details = {**ref, "name": "First", "workspace_name": "Cedar"}
        assert (await browser.post(PATH + "/name", json=details)).status_code == 204
        ceremony, options = await _start(browser, "setup/passkey", ref)
        proof = {
            **ref,
            "ceremony_id": ceremony,
            "credential_json": Authenticator().attestation(options),
        }

        async def operator() -> bool:
            try:
                await _reissue()
            except IdentityConflict:
                return False
            return True

        issued, response = await asyncio.gather(
            operator(), browser.post(PATH + "/passkey/verify", json=proof)
        )
        assert response.status_code == (400 if issued else 200)
        async with database.sessions() as db, transaction(db):
            assert bool(await db.scalar(select(Account.id))) is not issued
            assert bool(await db.scalar(select(Workspace.id))) is not issued
            assert bool(await db.scalar(select(Grant.digest))) is issued


async def _installed(send: AsyncMock) -> None:
    async with database.sessions() as db, transaction(db):
        db.add(Account(name="Existing"))
    await _start_worker()
    with pytest.raises(IdentityConflict):
        await _reissue()
    send.assert_not_awaited()


@pytest.mark.integration
@pytest.mark.parametrize("flow", [_complete, _retry, _compete, _installed])
def test_bootstrap_email(flow: Callable[[AsyncMock], Awaitable[None]]) -> None:
    """Concurrent workers preserve the private link and suspension never enables setup again."""

    async def scenario() -> None:
        await _clear_identity()
        try:
            with patch("app.modules.authn.mail.send_verification", new_callable=AsyncMock) as send:
                await flow(send)
        finally:
            await _clear_identity()
            await engine.dispose()

    with (
        patch.object(settings, "auth_origin", ORIGIN),
        patch.object(settings, "email_backend", "console"),
    ):
        asyncio.run(scenario())
