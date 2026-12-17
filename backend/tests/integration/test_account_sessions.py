"""Remote sign-out through independent cookie jars and real WebAuthn proofs."""

import asyncio
from datetime import timedelta
from unittest.mock import patch
from uuid import UUID

import pytest
from app.modules.identity.entities import Session
from app.modules.identity.secrets import IDLE_LIMIT, SESSION_LIMIT, now
from app.platform.config import settings
from sqlalchemy import update

from .browser import (
    ORIGIN,
    Authenticator,
    _bootstrap,
    _clear_identity,
    _client,
    _enroll,
    _sign_in,
    _start,
)
from .database import engine

PATH = "/api/accounts/me/sessions"
ALL = PATH + "/revoke-others"


async def _manage() -> None:
    async with _client() as client, _client() as phone, _client() as other:
        assert (await client.get(PATH)).status_code == 401
        key, account, workspace, token = await _bootstrap(client)
        phone.headers["User-Agent"] = (
            "Mozilla/5.0 (Android secret) Chrome/111.22 Mobile Safari/537.36"
        )
        assert (await _sign_in(phone, key)).status_code == 204
        response = await client.get(PATH)
        assert response.status_code == 200
        assert response.headers["Cache-Control"] == "no-store"
        assert token not in response.text
        assert "secret" not in response.text
        current, remote = response.json()["sessions"]
        assert set(remote) == {"id", "device", "current", "created_at", "last_seen_at"}
        assert current["current"]
        assert not remote["current"]
        assert remote["device"] == "Chrome on Android"
        assert (await phone.get(PATH)).json()["sessions"][0]["id"] == remote["id"]
        owner = {"expected_account_id": str(account), "expected_session_id": current["id"]}
        revoke = f"{PATH}/{remote['id']}/revoke"
        assert (await client.post(f"{PATH}/{current['id']}/revoke", json=owner)).status_code == 409
        assert (await phone.post(ALL, json=owner)).status_code == 409

        invite = await client.post(
            f"/api/workspaces/{workspace}/invitations", json={"role": "viewer"}
        )
        viewer = Authenticator()
        await _enroll(other, invite.json()["token"], "Viewer", viewer)
        assert (await _sign_in(other, viewer)).status_code == 204
        foreign = (await other.get(PATH)).json()
        assert len(foreign["sessions"]) == 1
        assert (await other.post(ALL, json=owner)).status_code == 409
        # A foreign or already removed target is indistinguishable from a signed-out device.
        assert (
            await other.post(
                revoke,
                json={
                    "expected_account_id": foreign["account_id"],
                    "expected_session_id": foreign["sessions"][0]["id"],
                },
            )
        ).status_code == 204

        async with engine.begin() as conn:
            await conn.execute(
                update(Session)
                .where(Session.account_id == account)
                .values(verified_at=now() - timedelta(minutes=6))
            )
        for path in (ALL, revoke):
            assert (await client.post(path, json=owner)).status_code == 403
        assert (await phone.get(PATH)).status_code == 200
        ceremony, options = await _start(client, "reauthentication")
        assert (
            await client.post(
                "/api/auth/reauthentication/verify",
                json={"ceremony_id": ceremony, "credential_json": key.assertion(options)},
            )
        ).status_code == 204
        assert (await client.post(revoke, json=owner)).status_code == 204
        assert (await phone.get("/api/accounts/me/passkeys")).status_code == 401
        assert (await client.post(revoke, json=owner)).status_code == 204
        assert len((await client.get(PATH)).json()["sessions"]) == 1

        async with _client() as laptop:
            assert (await _sign_in(phone, key)).status_code == 204
            assert (await _sign_in(laptop, key)).status_code == 204
            assert (await client.post(ALL, json=owner)).status_code == 204
            for device in (laptop, phone):
                assert (await device.get(PATH)).status_code == 401
        assert (await other.get(PATH)).status_code == 200
        assert (await client.get(PATH)).status_code == 200
        assert (await client.delete("/api/auth/session")).status_code == 204
        assert (await client.get(PATH)).status_code == 401


async def _expiry() -> None:
    async with _client() as client, _client() as second:
        key, _, _, _ = await _bootstrap(client)
        for field, limit in (("last_seen_at", IDLE_LIMIT), ("created_at", SESSION_LIMIT)):
            assert (await _sign_in(second, key)).status_code == 204
            _, remote = (await client.get(PATH)).json()["sessions"]
            async with engine.begin() as conn:
                await conn.execute(
                    update(Session)
                    .where(Session.management_id == UUID(remote["id"]))
                    .values({field: now() - limit})
                )
            assert len((await client.get(PATH)).json()["sessions"]) == 1
            assert (await second.get(PATH)).status_code == 401


@pytest.mark.integration
def test_active_sessions() -> None:
    """Check ownership, freshness, rotation, both expiry limits and server-side revocation."""

    async def scenario() -> None:
        await _clear_identity()
        try:
            await _manage()
            await _clear_identity()
            await _expiry()
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(scenario())
