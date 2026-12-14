"""Verify actual WebAuthn proofs and workspace authorization against PostgreSQL."""

import asyncio
import json
from base64 import urlsafe_b64encode
from dataclasses import dataclass, field
from datetime import timedelta
from hashlib import sha256
from os import urandom
from typing import Any
from unittest.mock import patch
from uuid import UUID

import cbor2
import httpx
import pytest
from app.core.config import settings
from app.core.database import Base, engine, transaction
from app.identity.access import WorkspacePermission, workspace_operation
from app.identity.grants import bootstrap, deactivate, issue_recovery, restore
from app.identity.models import Grant, RecoveryNotice, Role, Session, Workspace
from app.identity.secrets import FRESH_LIMIT, IDLE_LIMIT, RECOVERY_LIMIT, SESSION_LIMIT, digest, now
from app.main import app
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric.ec import (
    ECDSA,
    SECP256R1,
    EllipticCurvePrivateKey,
    generate_private_key,
)
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

ORIGIN = "https://product-tree.example.test"
RP_ID = "product-tree.example.test"
COOKIE = "__Host-pt_session"


def _encode(data: bytes) -> str:
    return urlsafe_b64encode(data).rstrip(b"=").decode()


def _client_data(kind: str, challenge: str, origin: str) -> bytes:
    return json.dumps({"type": kind, "challenge": challenge, "origin": origin}).encode()


@dataclass
class Authenticator:
    """One discoverable P-256 credential with a WebAuthn-compatible wire format."""

    identifier: bytes = field(default_factory=lambda: urandom(32))
    key: EllipticCurvePrivateKey = field(default_factory=lambda: generate_private_key(SECP256R1()))
    user_handle: str = ""
    counter: int = 0

    def _identity(self) -> dict[str, str]:
        encoded = _encode(self.identifier)
        return {"id": encoded, "rawId": encoded, "type": "public-key"}

    def attestation(self, options: dict[str, Any]) -> str:
        """Create a valid none-format registration attestation."""
        self.user_handle = options["user"]["id"]
        public = self.key.public_key().public_numbers()
        cose = cbor2.dumps(
            {1: 2, 3: -7, -1: 1, -2: public.x.to_bytes(32, "big"), -3: public.y.to_bytes(32, "big")}
        )
        attested = bytes(16) + len(self.identifier).to_bytes(2, "big") + self.identifier + cose
        auth_data = sha256(RP_ID.encode()).digest() + b"\x45" + bytes(4) + attested
        attestation = cbor2.dumps({"fmt": "none", "attStmt": {}, "authData": auth_data})
        client = _client_data("webauthn.create", options["challenge"], ORIGIN)
        return json.dumps(
            {
                **self._identity(),
                "response": {
                    "clientDataJSON": _encode(client),
                    "attestationObject": _encode(attestation),
                },
            }
        )

    def assertion(
        self, options: dict[str, Any], *, origin: str = ORIGIN, verified: bool = True
    ) -> str:
        """Sign the challenge with the authenticator's private key."""
        self.counter += 1
        flags = b"\x05" if verified else b"\x01"
        auth_data = sha256(RP_ID.encode()).digest() + flags + self.counter.to_bytes(4, "big")
        client = _client_data("webauthn.get", options["challenge"], origin)
        signature = self.key.sign(auth_data + sha256(client).digest(), ECDSA(hashes.SHA256()))
        return json.dumps(
            {
                **self._identity(),
                "response": {
                    "clientDataJSON": _encode(client),
                    "authenticatorData": _encode(auth_data),
                    "signature": _encode(signature),
                    "userHandle": self.user_handle,
                },
            }
        )


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url=ORIGIN, headers={"Origin": ORIGIN}
    )


async def _start(
    client: httpx.AsyncClient, path: str, body: dict[str, str] | None = None
) -> tuple[str, dict[str, Any]]:
    response = await client.post(f"/api/auth/{path}/options", json=body)
    assert response.status_code == 200, response.text
    data = response.json()
    return data["ceremony_id"], json.loads(data["public_key_json"])


async def _enroll(
    client: httpx.AsyncClient, token: str, name: str, authenticator: Authenticator
) -> None:
    ceremony, options = await _start(client, "registration", {"token": token, "name": name})
    response = await client.post(
        "/api/auth/registration/verify",
        json={"ceremony_id": ceremony, "credential_json": authenticator.attestation(options)},
    )
    assert response.status_code == 204, response.text


async def _sign_in(client: httpx.AsyncClient, authenticator: Authenticator) -> httpx.Response:
    ceremony, options = await _start(client, "sign-in")
    return await client.post(
        "/api/auth/sign-in/verify",
        json={"ceremony_id": ceremony, "credential_json": authenticator.assertion(options)},
    )


async def _bootstrap(client: httpx.AsyncClient) -> tuple[Authenticator, UUID, str, str]:
    async with AsyncSession(engine) as db, transaction(db):
        grant = await bootstrap(db)
    authenticator = Authenticator()
    await _enroll(client, grant, "Owner", authenticator)
    response = await _sign_in(client, authenticator)
    assert response.status_code == 204, response.text
    cookie = response.headers["Set-Cookie"]
    assert all(
        attribute in cookie for attribute in ("Secure", "HttpOnly", "SameSite=lax", "Path=/")
    )
    assert "Domain=" not in cookie
    session = (await client.get("/api/auth/session")).json()
    token = client.cookies.get(COOKIE)
    assert token is not None
    return authenticator, UUID(session["account"]["id"]), session["workspaces"][0]["id"], token


async def _workspace_flow(owner: httpx.AsyncClient, editor: httpx.AsyncClient) -> None:
    _, account_id, workspace, _ = await _bootstrap(owner)
    initial = (await owner.get("/api/auth/session")).json()
    assert initial["account"]["id"] == str(account_id)
    assert initial["workspaces"][0]["role"] == "owner"
    created = await owner.post("/api/workspaces/", json={"name": "Private"})
    assert created.status_code == 201
    private = created.json()["id"]

    path = f"/api/workspaces/{workspace}"
    assert (await editor.get(path)).status_code == 401
    assert (
        await owner.patch(
            path, json={"name": "Forgery"}, headers={"Origin": "https://other.example.test"}
        )
    ).status_code == 403
    no_origin = owner.build_request("DELETE", "/api/auth/session")
    del no_origin.headers["Origin"]
    assert (await owner.send(no_origin)).status_code == 403

    invitation = await owner.post(f"{path}/invitations", json={"role": "editor"})
    assert invitation.status_code == 201
    editor_key = Authenticator()
    await _enroll(editor, invitation.json()["token"], "Editor", editor_key)
    assert (await _sign_in(editor, editor_key)).status_code == 204
    editor_session = (await editor.get("/api/auth/session")).json()
    assert [item["id"] for item in editor_session["workspaces"]] == [workspace]
    editor_id = editor_session["account"]["id"]
    for hidden in (private, str(UUID(int=0))):
        denied = await editor.get(f"/api/workspaces/{hidden}")
        assert denied.status_code == 404
        assert denied.json()["code"] == "workspace_resource_not_found"
    assert (await editor.patch(path, json={"name": "Edited"})).status_code == 200
    denied = await editor.get(f"{path}/members")
    assert denied.status_code == 403
    assert denied.json()["code"] == "permission_denied"

    change = f"{path}/members/{editor_id}"
    assert (await owner.patch(change, json={"role": "viewer"})).status_code == 204
    assert (await editor.get(path)).json()["name"] == "Edited"
    assert (await editor.patch(path, json={"name": "Denied"})).status_code == 403
    conflict = await owner.delete(f"{path}/members/{account_id}")
    assert conflict.status_code == 409
    assert conflict.json()["code"] == "last_owner_required"
    assert (await owner.delete(change)).status_code == 204
    assert (await editor.get(path)).status_code == 404


async def _different_roles(owner: httpx.AsyncClient, collaborator: httpx.AsyncClient) -> None:
    """One session can edit one workspace while retaining read-only access to another."""
    _, _, workspace, _ = await _bootstrap(owner)
    editable = f"/api/workspaces/{workspace}"
    created = await owner.post("/api/workspaces/", json={"name": "Read only"})
    readable = f"/api/workspaces/{created.json()['id']}"

    key = Authenticator()
    first = await owner.post(f"{editable}/invitations", json={"role": "editor"})
    await _enroll(collaborator, first.json()["token"], "Collaborator", key)
    assert (await _sign_in(collaborator, key)).status_code == 204
    second = await owner.post(f"{readable}/invitations", json={"role": "viewer"})
    accepted = await collaborator.post("/api/workspaces/accept-invitation", json=second.json())
    assert accepted.status_code == 204

    assert (await collaborator.get(readable)).json()["role"] == "viewer"
    assert (await collaborator.patch(editable, json={"name": "Edited"})).status_code == 200
    assert (await collaborator.patch(readable, json={"name": "Denied"})).status_code == 403
    assert (await owner.get(readable)).json()["name"] == "Read only"
    assert (
        await collaborator.post(f"{editable}/invitations", json={"role": "owner"})
    ).status_code == 403
    member_id = (await collaborator.get("/api/auth/session")).json()["account"]["id"]
    assert (await owner.delete(f"{editable}/members/{member_id}")).status_code == 204
    assert (await collaborator.get(editable)).status_code == 404
    assert (await collaborator.get(readable)).json()["role"] == "viewer"


async def _workspace_transaction(client: httpx.AsyncClient) -> None:
    """A second database connection can lock a workspace only outside a protected write."""
    _, account_id, workspace, token = await _bootstrap(client)
    workspace_id = UUID(workspace)
    probe = (
        select(Workspace.id).where(Workspace.id == workspace_id).with_for_update(skip_locked=True)
    )
    async with AsyncSession(engine) as db, AsyncSession(engine) as observer:
        for permission in (WorkspacePermission.EDIT_CONTENT, WorkspacePermission.MANAGE_MEMBERS):
            async with workspace_operation(db, token, workspace_id, permission) as access:
                assert access.account_id == account_id
                assert access.workspace_id == workspace_id
                assert access.role is Role.OWNER
                async with transaction(observer):
                    assert await observer.scalar(probe) is None
            assert not db.in_transaction()
        async with (
            workspace_operation(db, token, workspace_id, WorkspacePermission.READ_CONTENT),
            transaction(observer),
        ):
            assert await observer.scalar(probe) == workspace_id


async def _reauthenticate(
    client: httpx.AsyncClient, authenticator: Authenticator, token: str
) -> str:
    ceremony, options = await _start(client, "reauthentication")
    response = await client.post(
        "/api/auth/reauthentication/verify",
        json={"ceremony_id": ceremony, "credential_json": authenticator.assertion(options)},
    )
    assert response.status_code == 204
    rotated = client.cookies.get(COOKIE)
    assert rotated is not None
    assert rotated != token
    async with _client() as attempt:
        attempt.cookies.set(COOKIE, token)
        assert (await attempt.get("/api/auth/session")).status_code == 401
    return rotated


async def _assertion_flow(client: httpx.AsyncClient) -> None:
    authenticator, _, workspace, token = await _bootstrap(client)
    for origin, verified in ((ORIGIN, False), ("https://other.example.test", True)):
        ceremony, options = await _start(client, "sign-in")
        response = await client.post(
            "/api/auth/sign-in/verify",
            json={
                "ceremony_id": ceremony,
                "credential_json": authenticator.assertion(
                    options, origin=origin, verified=verified
                ),
            },
        )
        assert response.status_code == 400
        assert response.json()["code"] == "authentication_failed"

    async with AsyncSession(engine) as db, transaction(db):
        session = await db.get(Session, digest(token))
        assert session is not None
        session.verified_at = now() - FRESH_LIMIT
    path = f"/api/workspaces/{workspace}/invitations"
    stale = await client.post(path, json={"role": "viewer"})
    assert stale.status_code == 403
    assert stale.json()["code"] == "fresh_authentication_required"
    token = await _reauthenticate(client, authenticator, token)
    assert (await client.post(path, json={"role": "viewer"})).status_code == 201
    assert (await client.delete("/api/auth/session")).status_code == 204

    async with _client() as attempt:
        attempt.cookies.set(COOKIE, token)
        assert (await attempt.get("/api/auth/session")).status_code == 401

    for lifetime, field_name in ((IDLE_LIMIT, "last_seen_at"), (SESSION_LIMIT, "created_at")):
        assert (await _sign_in(client, authenticator)).status_code == 204
        current = client.cookies.get(COOKIE)
        assert current is not None
        async with AsyncSession(engine) as db, transaction(db):
            session = await db.get(Session, digest(current))
            assert session is not None
            setattr(session, field_name, now() - lifetime)
        assert (await client.get("/api/auth/session")).status_code == 401


async def _recovery_flow(client: httpx.AsyncClient) -> None:
    old_key, account_id, workspace, _ = await _bootstrap(client)
    async with AsyncSession(engine) as db, transaction(db):
        expired = await issue_recovery(db, account_id, "owner@example.test")
        await db.flush()
        grant = await db.get(Grant, digest(expired))
        assert grant is not None
        assert timedelta(minutes=14) < grant.expires_at - now() <= RECOVERY_LIMIT
        grant.expires_at = now()
    invalid = await client.post("/api/auth/registration/options", json={"token": expired})
    assert invalid.status_code == 400

    async with AsyncSession(engine) as db, transaction(db):
        token = await issue_recovery(db, account_id, "owner@example.test")
    first = await _start(client, "registration", {"token": token})
    second = await _start(client, "registration", {"token": token})
    keys = [Authenticator(), Authenticator()]
    responses = await asyncio.gather(
        *(
            client.post(
                "/api/auth/registration/verify",
                json={"ceremony_id": ceremony, "credential_json": key.attestation(options)},
            )
            for (ceremony, options), key in zip((first, second), keys, strict=True)
        )
    )
    statuses = [response.status_code for response in responses]
    assert sorted(statuses) == [204, 400]
    assert (await client.get("/api/auth/session")).status_code == 401
    assert (await _sign_in(client, old_key)).status_code == 400
    assert (await _sign_in(client, keys[statuses.index(204)])).status_code == 204
    assert (await client.get(f"/api/workspaces/{workspace}")).status_code == 200

    async with AsyncSession(engine) as db, transaction(db):
        notice = await db.scalar(select(RecoveryNotice))
        assert notice is not None
        assert notice.recipient == "owner@example.test"
        pending = await issue_recovery(db, account_id, "owner@example.test")
    async with AsyncSession(engine) as db, transaction(db):
        await deactivate(db, account_id)
    assert (await client.get("/api/auth/session")).status_code == 401
    assert (await _sign_in(client, keys[statuses.index(204)])).status_code == 400
    async with AsyncSession(engine) as db, transaction(db):
        await restore(db, account_id)
    assert (await client.get("/api/auth/session")).status_code == 401
    assert (
        await client.post("/api/auth/registration/options", json={"token": pending})
    ).status_code == 400
    assert (await _sign_in(client, keys[statuses.index(204)])).status_code == 204
    assert (await client.get(f"/api/workspaces/{workspace}")).json()["role"] == "owner"


async def _clear_identity() -> None:
    async with engine.begin() as connection:
        tables = ", ".join(sorted(Base.metadata.tables))
        await connection.execute(text(f"TRUNCATE {tables}"))


@pytest.mark.integration
@pytest.mark.parametrize("flow", ["workspace", "roles", "transaction", "assertion", "recovery"])
def test_identity_boundary(flow: str) -> None:
    """Exercise one isolated authorization or account lifecycle scenario."""

    async def verify() -> None:
        await _clear_identity()
        try:
            async with _client() as first, _client() as second:
                match flow:
                    case "workspace":
                        await _workspace_flow(first, second)
                    case "roles":
                        await _different_roles(first, second)
                    case "transaction":
                        await _workspace_transaction(first)
                    case "assertion":
                        await _assertion_flow(first)
                    case "recovery":
                        await _recovery_flow(first)
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(verify())
