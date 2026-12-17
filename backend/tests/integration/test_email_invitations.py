"""Only an emailed link can authorize the invited mailbox and workspace."""

import asyncio
from datetime import timedelta
from unittest.mock import AsyncMock, patch
from uuid import UUID

import pytest
from app.modules.authn.exceptions import EmailDeliveryFailed
from app.modules.authn.secrets import now
from app.modules.identity.entities import VerifiedEmail
from app.modules.workspaces.entities import Membership
from app.platform.config import settings
from httpx import AsyncClient
from sqlalchemy import insert, update

from .browser import ORIGIN, Authenticator, _bootstrap, _clear_identity, _client, _sign_in, _start
from .database import engine

SETUP = "/api/auth/setup"
EMAIL = "invitee@example.org"
BODY = {"email": EMAIL, "role": "editor"}


async def _open(browser: AsyncClient, send: AsyncMock) -> dict[str, str]:
    assert send.await_args
    link = send.await_args.args[1]
    assert link.startswith(ORIGIN + "/enroll#")
    response = await browser.post(SETUP + "/start", json={"token": link.split("#")[1]})
    assert response.status_code == 200, response.text
    return response.json()


async def _delivery(owner: AsyncClient, browser: AsyncClient, path: str, send: AsyncMock) -> None:
    send.side_effect = EmailDeliveryFailed()
    assert (await owner.post(path, json=BODY)).status_code == 202
    pending = (await owner.get(path)).json()["pending"]
    assert len(pending) == 1
    assert pending[0]["delivery"] == "failed"
    assert send.await_args
    token = send.await_args.args[1].split("#")[1]
    assert (await browser.post(SETUP + "/start", json={"token": token})).status_code == 400
    send.side_effect = None
    assert (await owner.post(path + "/" + pending[0]["id"] + "/resend")).status_code == 202
    state = await _open(browser, send)
    assert state["phase"] == "name"
    assert state["email"] == EMAIL
    assert (
        await browser.post(SETUP + "/passkey/options", json={"id": state["id"]})
    ).status_code == 400
    assert send.await_args
    token = send.await_args.args[1].split("#")[1]
    pending = (await owner.get(path)).json()["pending"]
    assert pending[0]["delivery"] == "sent"
    assert token not in str(pending)
    assert (await owner.post(path + "/" + pending[0]["id"] + "/resend")).status_code == 202
    assert (await browser.post(SETUP + "/status")).json() is None
    assert (await browser.post(SETUP + "/start", json={"token": token})).status_code == 400
    await _open(browser, send)
    with patch("app.modules.authn.proofs.grants.now", return_value=now() + timedelta(hours=1)):
        assert (await browser.post(SETUP + "/status")).json() is None
    current = (await owner.get(path)).json()["pending"][0]
    assert (await owner.delete(path + "/" + current["id"])).status_code == 204
    assert (await browser.post(SETUP + "/status")).json() is None


async def _join(owner: AsyncClient, browser: AsyncClient, path: str, send: AsyncMock) -> None:
    assert (await owner.post(path, json=BODY)).status_code == 202
    state = await _open(browser, send)
    ref = {"id": state["id"]}
    assert (
        await browser.post(SETUP + "/name", json={**ref, "name": "New user"})
    ).status_code == 204
    assert (
        await browser.post(SETUP + "/email", json={**ref, "email": "other@example.org"})
    ).status_code == 400
    key = Authenticator()
    ceremony, options = await _start(browser, "setup/passkey", ref)
    finish = {**ref, "ceremony_id": ceremony, "credential_json": key.attestation(options)}
    assert (await browser.post(SETUP + "/passkey/verify", json=finish)).status_code == 200
    assert (await _sign_in(browser, key)).status_code == 204
    assert (await browser.get(path)).status_code == 403
    assert (await owner.get(path)).json()["pending"] == []
    assert (await owner.post(path, json={**BODY, "role": "owner"})).status_code == 202
    wrong = await _open(owner, send)
    assert (await owner.post(SETUP + "/accept", json={"id": wrong["id"]})).status_code == 400
    assert send.await_args
    token = send.await_args.args[1].split("#")[1]
    assert (
        await browser.post("/api/workspaces/accept-invitation", json={"token": token})
    ).status_code == 400
    existing = await _open(browser, send)
    assert existing["phase"] == "existing"
    assert (await browser.post(SETUP + "/accept", json={"id": existing["id"]})).status_code == 204
    workspaces = (await browser.get("/api/auth/session")).json()["workspaces"]
    assert [(item["id"], item["role"]) for item in workspaces] == [
        (state["workspace_id"], "editor")
    ]


async def _existing(owner: AsyncClient, browser: AsyncClient, path: str, send: AsyncMock) -> None:
    assert (await owner.post(path, json=BODY)).status_code == 202
    state = await _open(browser, send)
    assert state["phase"] == "name"
    account = (await owner.get("/api/auth/session")).json()["account"]["id"]
    async with engine.begin() as conn:
        await conn.execute(
            insert(VerifiedEmail).values(account_id=UUID(account), address=EMAIL, verified_at=now())
        )
    assert (await browser.post(SETUP + "/status")).json()["phase"] == "existing"
    assert (await browser.post(SETUP + "/accept", json={"id": state["id"]})).status_code == 401
    state = await _open(owner, send)
    results = await asyncio.gather(
        *(owner.post(SETUP + "/accept", json={"id": state["id"]}) for _ in range(2))
    )
    assert sorted(result.status_code for result in results) == [204, 400]


async def _authority(owner: AsyncClient, browser: AsyncClient, path: str, send: AsyncMock) -> None:
    assert (await owner.post(path, json=BODY)).status_code == 202
    state = await _open(browser, send)
    new = (await owner.post("/api/workspaces/", json={"name": "Another"})).json()["id"]
    identifier = (await owner.get(path)).json()["pending"][0]["id"]
    foreign = f"/api/workspaces/{new}/email-invitations/{identifier}"
    assert (await owner.delete(foreign)).status_code == 409
    assert (await owner.post(foreign + "/resend")).status_code == 409
    async with engine.begin() as conn:
        await conn.execute(
            update(Membership)
            .where(Membership.workspace_id == UUID(state["workspace_id"]))
            .values(role="viewer")
        )
    assert (await owner.get(path)).status_code == 403
    assert (await owner.delete(path + "/" + identifier)).status_code == 403
    assert (
        await browser.post(SETUP + "/name", json={"id": state["id"], "name": "Blocked"})
    ).status_code == 403


@pytest.mark.integration
@pytest.mark.parametrize("case", ["delivery", "join", "existing", "authority"])
def test_addressed_invitation(case: str) -> None:
    """Run each workflow with a real workspace and isolated attempt windows."""

    async def scenario() -> None:
        await _clear_identity()
        try:
            async with _client() as owner, _client() as browser:
                _, _, workspace, _ = await _bootstrap(owner)
                base = f"/api/workspaces/{workspace}"
                with (
                    patch.object(settings, "email_backend", "console"),
                    patch("app.modules.authn.mail.send_invitation", new_callable=AsyncMock) as send,
                ):
                    assert (
                        await owner.post(base + "/invitations", json={"role": "viewer"})
                    ).status_code == 409
                    await {
                        "delivery": _delivery,
                        "join": _join,
                        "existing": _existing,
                        "authority": _authority,
                    }[case](owner, browser, base + "/email-invitations", send)
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(scenario())
