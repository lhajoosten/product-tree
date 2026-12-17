"""One private setup opportunity across processes, restarts and operator reissue."""

import asyncio
from collections.abc import Awaitable, Callable
from datetime import timedelta
from unittest.mock import AsyncMock, patch
from uuid import UUID

import pytest
from app.main import app
from app.modules.authn.entities import BootstrapState
from app.modules.authn.exceptions import EmailDeliveryFailed
from app.modules.authn.operator import _execute, _parser
from app.modules.authn.proofs.grants import bootstrap, deactivate
from app.modules.authn.secrets import now
from app.modules.identity.entities import Account, VerifiedEmail
from app.modules.identity.public import IdentityConflict
from app.modules.workspaces.entities import Workspace
from app.platform.config import settings
from app.platform.database import transaction
from httpx import AsyncClient
from pydantic import SecretStr
from sqlalchemy import select

from .browser import ORIGIN, Authenticator, _clear_identity, _client, _sign_in, _start
from .database import database, engine

EMAIL = "owner@example.org"
PATH = "/api/auth/setup"


async def _start_worker() -> None:
    async with app.router.lifespan_context(app):
        pass


SECRET = "a" * 64
INSTALL = PATH + "/install"


async def _mode(browser: AsyncClient) -> str:
    response = await browser.post(PATH + "/installation")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert SECRET not in response.text
    return response.json()["mode"]


async def _begin(browser: AsyncClient, secret: str = SECRET) -> dict[str, str]:
    response = await browser.post(INSTALL, json={"secret": secret})
    assert response.status_code == 200
    assert secret not in response.text
    assert "HttpOnly" in response.headers["set-cookie"]
    state = response.json()
    assert state["first_owner"]
    return {"id": state["id"]}


async def _verified(browser: AsyncClient, send: AsyncMock, ref: dict[str, str]) -> None:
    assert (await browser.post(PATH + "/email", json={**ref, "email": EMAIL})).status_code == 204
    assert send.await_args
    address, code = send.await_args.args
    assert address == EMAIL
    assert len(code) == 8
    assert (await browser.post(PATH + "/confirm", json={**ref, "code": code})).status_code == 204
    assert (await browser.post(PATH + "/status")).json()["phase"] == "name"


async def _operator_attempt() -> None:
    """The CLI must not replace an in-progress production claim."""
    with pytest.raises(IdentityConflict):
        await _execute(_parser("operator").parse_args(["bootstrap"]))


async def _complete(send: AsyncMock) -> None:
    await asyncio.gather(_start_worker(), _start_worker())
    send.assert_not_awaited()
    async with _client() as browser, _client() as stranger:
        assert await _mode(browser) == "secret"
        assert (await browser.post(INSTALL, json={})).status_code == 400
        assert (await browser.post(INSTALL, json={"secret": "b" * 64})).status_code == 400
        assert (
            await browser.post(
                INSTALL, json={"secret": SECRET}, headers={"origin": "https://other.example.org"}
            )
        ).status_code == 403
        ref = await _begin(browser)
        await _start_worker()
        assert (await browser.post(PATH + "/status")).json()["phase"] == "email"
        assert await _mode(stranger) == "claimed"
        assert (await stranger.post(INSTALL, json={"secret": SECRET})).status_code == 400
        assert (await stranger.post(PATH + "/status")).json() is None
        assert (await browser.post(PATH + "/passkey/options", json=ref)).status_code == 400
        details = {**ref, "name": "First", "workspace_name": "Cedar"}
        assert (await browser.post(PATH + "/name", json=details)).status_code == 400
        await _verified(browser, send, ref)
        assert (await browser.post(PATH + "/passkey/options", json=ref)).status_code == 400
        assert (await stranger.post(PATH + "/name", json=details)).status_code == 400
        assert (await browser.post(PATH + "/name", json=details)).status_code == 204
        assert (await browser.post(PATH + "/status")).json()["workspace"] == "Cedar"
        key = Authenticator()
        ceremony, options = await _start(browser, "setup/passkey", ref)
        proof = {**ref, "ceremony_id": ceremony, "credential_json": key.attestation(options)}
        first, second, _ = await asyncio.gather(
            browser.post(PATH + "/passkey/verify", json=proof),
            browser.post(PATH + "/passkey/verify", json=proof),
            _operator_attempt(),
        )
        assert sorted([first.status_code, second.status_code]) == [200, 400]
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
        assert await _mode(stranger) == "initialized"
        assert (await stranger.post(INSTALL, json={"secret": SECRET})).status_code == 409
        send.assert_awaited_once()


async def _retry(send: AsyncMock) -> None:
    async with _client() as browser, _client() as other:
        results = await asyncio.gather(
            *(client.post(INSTALL, json={"secret": SECRET}) for client in (browser, other))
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
        with patch.object(settings, "installation_secret", SecretStr("b" * 64)):
            assert (await client.post(PATH + "/status")).json() is None
            await _begin(client, "b" * 64)
            with patch(
                "app.modules.authn.proofs.grants.now", return_value=now() + timedelta(minutes=59)
            ):
                assert (await client.post(PATH + "/status")).json()["phase"] == "email"
            with patch(
                "app.modules.authn.proofs.grants.now", return_value=now() + timedelta(hours=1)
            ):
                assert (await client.post(PATH + "/status")).json() is None
                assert (await client.post(INSTALL, json={"secret": "b" * 64})).status_code == 400
        assert (await browser.post(INSTALL, json={"secret": SECRET})).status_code == 400


async def _local(send: AsyncMock) -> None:
    async with _client() as browser:
        with patch.object(settings, "installation_secret", None):
            assert await _mode(browser) == "locked"
            assert (await browser.post(INSTALL, json={})).status_code == 400
            async with database.sessions() as db, transaction(db):
                with pytest.raises(IdentityConflict):
                    await bootstrap(db)
            with (
                patch.object(settings, "environment", "development"),
                patch.object(settings, "auth_origin", "http://localhost:5173"),
                patch.object(settings, "email_backend", "smtp"),
            ):
                browser.headers["origin"] = "http://localhost:5173"
                assert await _mode(browser) == "local"
                state = (await browser.post(INSTALL, json={})).json()
                assert state["phase"] == "name"
                assert state["first_owner"]
                assert not state["password_enabled"]
                assert (await browser.post(INSTALL, json={})).status_code == 400
                send.assert_not_awaited()


async def _no_mail(send: AsyncMock) -> None:
    with patch.object(settings, "email_backend", "smtp"):
        async with _client() as browser:
            ref = await _begin(browser)
            assert (
                await browser.post(
                    PATH + "/name", json={**ref, "name": "First", "workspace_name": "Ash"}
                )
            ).status_code == 204
            assert (await browser.post(PATH + "/authenticator", json=ref)).status_code == 400
            ceremony, options = await _start(browser, "setup/passkey", ref)
            proof = {
                **ref,
                "ceremony_id": ceremony,
                "credential_json": Authenticator().attestation(options),
            }
            assert (await browser.post(PATH + "/passkey/verify", json=proof)).status_code == 200
            assert await _mode(browser) == "initialized"
            send.assert_not_awaited()


async def _limited(send: AsyncMock) -> None:
    with patch("app.modules.authn.attempts.now", return_value=now()):
        await _check_limit(send)


async def _check_limit(send: AsyncMock) -> None:
    async with _client() as browser:
        for _ in range(5):
            assert (await browser.post(INSTALL, json={"secret": "wrong"})).status_code == 400
        assert (await browser.post(INSTALL, json={"secret": SECRET})).status_code == 429
        assert await _mode(browser) == "secret"
        send.assert_not_awaited()


async def _installed(send: AsyncMock) -> None:
    async with database.sessions() as db, transaction(db):
        db.add(Account(name="Existing"))
    await _start_worker()
    async with _client() as browser:
        assert await _mode(browser) == "initialized"
        assert (await browser.post(INSTALL, json={"secret": SECRET})).status_code == 409
    send.assert_not_awaited()


@pytest.mark.integration
@pytest.mark.parametrize("flow", [_complete, _retry, _local, _no_mail, _limited, _installed])
def test_bootstrap_email(flow: Callable[[AsyncMock], Awaitable[None]]) -> None:
    """Concurrent workers preserve setup and suspension never enables setup again."""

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
        patch.object(settings, "environment", "production"),
        patch.object(settings, "email_verification_key", SecretStr("v" * 64)),
        patch.object(settings, "installation_secret", SecretStr(SECRET)),
        patch.object(settings, "email_backend", "console"),
    ):
        asyncio.run(scenario())
