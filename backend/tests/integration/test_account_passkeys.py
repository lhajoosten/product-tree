"""Account-bound backup credentials, verified against PostgreSQL and WebAuthn."""

import asyncio
import json
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

import pytest
from app.modules.identity.entities import Session
from app.modules.identity.secrets import now
from app.platform.config import settings
from sqlalchemy import update

from .browser import (
    ORIGIN,
    Authenticator,
    _bootstrap,
    _clear_identity,
    _client,
    _encode,
    _enroll,
    _sign_in,
)
from .database import engine

PATH = "/api/accounts/me/passkeys"


async def _manage() -> None:
    async with _client() as client, _client() as other:
        assert (await other.get(PATH)).status_code == 401
        first, account, workspace, _ = await _bootstrap(client)
        owner = {"expected_account_id": str(account)}
        response = await client.get(PATH)
        assert response.status_code == 200
        assert response.headers["Cache-Control"] == "no-store"
        assert _encode(first.identifier) not in response.text
        (original,) = response.json()["passkeys"]
        assert set(original) == {"id", "label", "created_at", "last_used_at"}
        assert original["last_used_at"]
        revoke = f"{PATH}/{original['id']}/revoke"
        assert (await client.post(revoke, json=owner)).status_code == 409
        assert (
            await client.post(PATH + "/options", json={"expected_account_id": str(uuid4())})
        ).status_code == 409
        assert (
            await client.post(
                PATH + "/options", json=owner, headers={"Origin": "https://other.example.org"}
            )
        ).status_code == 403
        second = Authenticator()

        async def start(*, verified: bool = True) -> dict[str, str]:
            result = await client.post(PATH + "/options", json=owner)
            assert result.status_code == 200, result.text
            options = json.loads(result.json()["public_key_json"])
            assert options["user"]["id"] == _encode(account.bytes)
            assert options["authenticatorSelection"]["userVerification"] == "required"
            assert options["excludeCredentials"][0]["id"] == _encode(first.identifier)
            return {
                **owner,
                "ceremony_id": result.json()["ceremony_id"],
                "label": " Backup ",
                "credential_json": second.attestation(options, verified=verified),
            }

        invite = await client.post(
            f"/api/workspaces/{workspace}/invitations", json={"role": "viewer"}
        )
        viewer = Authenticator()
        await _enroll(other, invite.json()["token"], "Viewer", viewer)
        assert (await _sign_in(other, viewer)).status_code == 204
        viewer_owner = {"expected_account_id": (await other.get(PATH)).json()["account_id"]}
        assert (
            await other.patch(f"{PATH}/{original['id']}", json={**viewer_owner, "label": "Other"})
        ).status_code == 409
        assert (await other.post(revoke, json=viewer_owner)).status_code == 409
        unverified = await start(verified=False)
        assert (await client.post(PATH + "/verify", json=unverified)).status_code == 400
        # Abandon one prompt. Another signed-in session of the same owner cannot finish it.
        await start()
        body = await start()
        assert (await _sign_in(other, first)).status_code == 204
        assert (await other.post(PATH + "/verify", json=body)).status_code == 400
        assert (await client.post(PATH + "/verify", json=body)).status_code == 400
        body = await start()
        response = await client.post(PATH + "/verify", json=body)
        assert response.status_code == 204, response.text
        assert (await client.post(PATH + "/verify", json=body)).status_code == 400
        keys = (await client.get(PATH)).json()["passkeys"]
        assert len(keys) == 2
        backup = next(key for key in keys if key["label"] == "Backup")
        assert backup["created_at"]
        assert backup["last_used_at"] is None
        edit = f"{PATH}/{backup['id']}"
        assert (await client.patch(edit, json={**owner, "label": "  "})).status_code == 422
        assert (await client.patch(edit, json={**owner, "label": "Phone"})).status_code == 204
        assert (await _sign_in(other, second)).status_code == 204
        keys = (await other.get(PATH)).json()["passkeys"]
        assert next(key for key in keys if key["label"] == "Phone")["last_used_at"]
        results = await asyncio.gather(
            client.post(revoke, json=owner), other.post(edit + "/revoke", json=owner)
        )
        assert sorted(result.status_code for result in results) == [204, 409]
        removed, remaining = (first, second) if results[0].status_code == 204 else (second, first)
        assert (await _sign_in(other, removed)).status_code == 400
        assert (await _sign_in(other, remaining)).status_code == 204
        assert len((await client.get(PATH)).json()["passkeys"]) == 1


async def _stale() -> None:
    async with _client() as client:
        _, account, _, _ = await _bootstrap(client)
        owner = {"expected_account_id": str(account)}
        start = (await client.post(PATH + "/options", json=owner)).json()
        credential = Authenticator().attestation(json.loads(start["public_key_json"]))
        key = (await client.get(PATH)).json()["passkeys"][0]
        async with engine.begin() as connection:
            await connection.execute(
                update(Session).values(verified_at=now() - timedelta(minutes=6))
            )
        body = {
            **owner,
            "label": "Backup",
            "ceremony_id": start["ceremony_id"],
            "credential_json": credential,
        }
        assert (await client.post(PATH + "/verify", json=body)).status_code == 403
        assert (await client.post(PATH + "/options", json=owner)).status_code == 403
        edit = f"{PATH}/{key['id']}"
        assert (await client.patch(edit, json={**owner, "label": "Other"})).status_code == 403
        assert (await client.post(edit + "/revoke", json=owner)).status_code == 403
        assert (await client.get(PATH)).json()["passkeys"] == [key]


@pytest.mark.integration
def test_passkey_management() -> None:
    """Check session binding, one-use registration, freshness and the last-method invariant."""

    async def scenario() -> None:
        await _clear_identity()
        try:
            await _manage()
            await _clear_identity()
            await _stale()
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(scenario())
