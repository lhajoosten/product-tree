"""Verify actual WebAuthn proofs and workspace authorization against PostgreSQL."""

import asyncio
import json
import subprocess
import sys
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
from app.main import app
from app.modules.identity.contracts import Invitation
from app.modules.identity.entities import Grant, RecoveryNotice, Session
from app.modules.identity.exceptions import IdentityConflict
from app.modules.identity.grants import bootstrap, deactivate, issue_recovery, restore
from app.modules.identity.public import Role
from app.modules.identity.secrets import (
    FRESH_LIMIT,
    IDLE_LIMIT,
    RECOVERY_LIMIT,
    SESSION_LIMIT,
    digest,
    now,
)
from app.modules.workspaces import enrollment
from app.modules.workspaces.access import WorkspacePermission, workspace_operation
from app.modules.workspaces.entities import Membership, Workspace
from app.platform.config import settings
from app.platform.database import Base, engine, transaction
from app.schemas.tree import Draft, TreeSnapshot
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric.ec import (
    ECDSA,
    SECP256R1,
    EllipticCurvePrivateKey,
    generate_private_key,
)
from fastapi.testclient import TestClient
from opentelemetry.proto.collector.logs.v1.logs_service_pb2 import ExportLogsServiceRequest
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
    ceremony, options = await _start(
        client, "registration", {"token": token, "name": name, "purpose": "enrollment"}
    )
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
    assert initial["workspaces"][0]["name"] == "Personal workspace"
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
    wrong_flow = await editor.post(
        "/api/auth/registration/options",
        json={**invitation.json(), "purpose": "recovery", "name": "Editor"},
    )
    assert wrong_flow.status_code == 400
    assert wrong_flow.json()["code"] == "authentication_failed"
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
    # A promotion after review must invalidate both older role and removal decisions.
    reviewed = f"{change}?expected_role=editor"
    assert (await owner.patch(reviewed, json={"role": "owner"})).status_code == 204
    for stale in (
        await owner.patch(reviewed, json={"role": "viewer"}),
        await owner.delete(reviewed),
    ):
        assert stale.status_code == 409
        assert stale.json()["code"] == "identity_conflict"
    assert (await editor.get(path)).json()["role"] == "owner"
    assert (await owner.patch(change, json={"role": "viewer"})).status_code == 204
    assert (await editor.get(path)).json()["name"] == "Edited"
    assert (await editor.patch(path, json={"name": "Denied"})).status_code == 403
    own = f"{path}/members/{account_id}"
    demotion = await owner.patch(f"{own}?expected_role=owner", json={"role": "editor"})
    assert demotion.status_code == 409
    assert demotion.json()["code"] == "last_owner_required"
    conflict = await owner.delete(own)
    assert conflict.status_code == 409
    assert conflict.json()["code"] == "last_owner_required"
    assert (await owner.delete(change)).status_code == 204
    assert (await editor.get(path)).status_code == 404


async def _product_flow(owner: httpx.AsyncClient, collaborator: httpx.AsyncClient) -> None:
    """A stable product URL always requires current access to the matching workspace."""
    _, _, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"
    products = f"{root}/products"
    assert (await collaborator.get(products)).status_code == 401
    assert (await collaborator.post(products, json={"name": "Private"})).status_code == 401
    assert (await owner.get(products)).json() == []
    for invalid in ("   ", "a" * 121):
        assert (await owner.post(products, json={"name": invalid})).status_code == 422
    created = await owner.post(products, json={"name": "  Northstar Labs  "})
    assert created.status_code == 201
    product = created.json()
    assert product["name"] == "Northstar Labs"
    duplicate = await owner.post(products, json={"name": "  NORTHSTAR labs  "})
    assert duplicate.status_code == 409
    assert duplicate.json()["code"] == "product_name_taken"
    url = f"{products}/{product['id']}"
    assert (await collaborator.get(url)).status_code == 401
    assert (await owner.get(url)).json() == product
    assert (await owner.get(products)).json() == [product]
    assert created.headers["Cache-Control"] == "no-store"

    other = await owner.post("/api/workspaces/", json={"name": "Other"})
    second = f"/api/workspaces/{other.json()['id']}"
    other_products = f"{second}/products"
    assert (await owner.post(other_products, json={"name": product["name"]})).status_code == 201
    invite = await owner.post(f"{root}/invitations", json={"role": "editor"})
    key = Authenticator()
    await _enroll(collaborator, invite.json()["token"], "Collaborator", key)
    assert (await _sign_in(collaborator, key)).status_code == 204
    assert (await collaborator.get(other_products)).status_code == 404
    assert (await collaborator.post(other_products, json={"name": "Hidden"})).status_code == 404
    assert (await collaborator.post(products, json={"name": "Atlas"})).status_code == 201
    invite = await owner.post(f"{second}/invitations", json={"role": "viewer"})
    joined = await collaborator.post("/api/workspaces/accept-invitation", json=invite.json())
    assert joined.status_code == 204
    assert (await collaborator.post(other_products, json={"name": "Denied"})).status_code == 403
    assert (await collaborator.post(products, json={"name": "Beacon"})).status_code == 201
    for missing in (f"{other_products}/{product['id']}", f"{products}/{UUID(int=0)}"):
        denied = await collaborator.get(missing)
        assert denied.status_code == 404
        assert denied.json()["code"] == "workspace_resource_not_found"

    account = (await collaborator.get("/api/auth/session")).json()["account"]["id"]
    membership = f"{root}/members/{account}"
    assert (await owner.patch(membership, json={"role": "viewer"})).status_code == 204
    assert (await collaborator.post(products, json={"name": "Denied"})).status_code == 403
    assert (await collaborator.get(url)).json() == product
    items = (await collaborator.get(products)).json()
    assert [item["name"] for item in items] == ["Atlas", "Beacon", "Northstar Labs"]
    assert (await owner.delete(membership)).status_code == 204
    assert (await collaborator.get(url)).status_code == 404
    assert (await collaborator.get(products)).status_code == 404
    assert (await collaborator.post(products, json={"name": "Denied"})).status_code == 404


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
    before = (await collaborator.get("/api/auth/session")).json()
    second = await owner.post(f"{readable}/invitations", json={"role": "viewer"})
    accepted = await collaborator.post("/api/workspaces/accept-invitation", json=second.json())
    assert accepted.status_code == 204
    after = (await collaborator.get("/api/auth/session")).json()
    assert after["account"]["id"] == before["account"]["id"]
    assert {item["id"]: item["role"] for item in after["workspaces"]} == {
        workspace: "editor",
        created.json()["id"]: "viewer",
    }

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


async def _commit_failure(owner: httpx.AsyncClient) -> None:
    """A deferred conflict must replace the success response and undo session refresh."""
    _, _, workspace, token = await _bootstrap(owner)
    path = f"/api/workspaces/{workspace}"
    created = await owner.post("/api/workspaces/", json={"name": "Taken"})
    assert created.status_code == 201
    last_seen = select(Session.last_seen_at).where(Session.digest == digest(token))
    async with engine.begin() as connection:
        before = await connection.scalar(last_seen)
        assert before is not None
        await connection.execute(
            text(
                "ALTER TABLE workspaces ADD CONSTRAINT test_name UNIQUE (name) DEFERRABLE INITIALLY DEFERRED"
            )
        )
    try:
        response = await owner.patch(path, json={"name": "Taken"})
        assert response.status_code == 409
        assert response.json()["code"] == "data_integrity"
        assert response.headers["cache-control"] == "no-store"
        async with engine.connect() as connection:
            assert await connection.scalar(last_seen) == before
        assert (await owner.get(path)).json()["name"] == "Personal workspace"
    finally:
        async with engine.begin() as connection:
            await connection.execute(text("ALTER TABLE workspaces DROP CONSTRAINT test_name"))


async def _downgrade_during_write(owner: httpx.AsyncClient, editor: httpx.AsyncClient) -> None:
    """Wait for PostgreSQL to confirm the endpoint is blocked before committing the downgrade."""
    _, _, workspace, _ = await _bootstrap(owner)
    path = f"/api/workspaces/{workspace}"
    invitation = await owner.post(f"{path}/invitations", json={"role": "editor"})
    key = Authenticator()
    await _enroll(editor, invitation.json()["token"], "Editor", key)
    assert (await _sign_in(editor, key)).status_code == 204
    editor_id = UUID((await editor.get("/api/auth/session")).json()["account"]["id"])
    async with asyncio.TaskGroup() as tasks, AsyncSession(engine) as db, transaction(db):
        await db.get(Workspace, UUID(workspace), with_for_update=True)
        member = await db.get(Membership, (UUID(workspace), editor_id))
        assert member is not None
        assert member.role == Role.EDITOR
        pending = tasks.create_task(editor.patch(path, json={"name": "Stale"}))
        blocked = text(
            "SELECT EXISTS (SELECT FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid)))"
        )
        async with asyncio.timeout(5):
            while not await db.scalar(blocked):
                assert not pending.done()
                await asyncio.sleep(0.01)
        member.role = Role.VIEWER
    assert pending.result().status_code == 403
    assert pending.result().json()["code"] == "permission_denied"
    assert (await owner.get(path)).json()["name"] == "Personal workspace"


@pytest.mark.integration
@pytest.mark.parametrize("scenario", ["commit", "downgrade"])
def test_workspace_endpoint_transaction(scenario: str) -> None:
    """Exercise the actual HTTP response and PostgreSQL transaction together."""

    async def verify() -> None:
        await _clear_identity()
        try:
            async with _client() as owner, _client() as editor:
                if scenario == "commit":
                    await _commit_failure(owner)
                else:
                    await _downgrade_during_write(owner, editor)
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(verify())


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
    wrong_flow = await client.post(
        "/api/auth/registration/options",
        json={"token": token, "name": "New account", "purpose": "enrollment"},
    )
    assert wrong_flow.status_code == 400
    assert wrong_flow.json()["code"] == "authentication_failed"
    assert (await client.get(f"/api/workspaces/{workspace}")).status_code == 200
    first = await _start(client, "registration", {"token": token, "purpose": "recovery"})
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
    assert (await client.get(f"/api/workspaces/{workspace}")).status_code == 401
    reused = await client.post("/api/auth/registration/options", json={"token": token})
    assert reused.status_code == 400
    assert reused.json()["code"] == invalid.json()["code"] == "authentication_failed"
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


async def _background_flow(owner: httpx.AsyncClient, viewer: httpx.AsyncClient) -> None:
    _, _, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"
    products = f"{root}/products"

    async def create(name: str, **fields: str) -> str:
        result = await owner.post(products, json={"name": name, **fields})
        assert result.status_code == 201
        return f"{products}/{result.json()['id']}/tree"

    assert (
        await owner.post(products, json={"name": "Plain", "background": "invalid"})
    ).status_code == 422
    plain = await create("Plain", background="blank")
    original = await create("Original")
    assert (await owner.get(original)).json()["background"] == "mountains"
    assert (await owner.get(plain)).json()["background"] == "blank"
    invite = await owner.post(f"{root}/invitations", json={"role": "viewer"})
    key = Authenticator()
    await _enroll(viewer, invite.json()["token"], "Viewer", key)
    assert (await _sign_in(viewer, key)).status_code == 204
    assert (await owner.post(plain, json={"kind": "icon", "icon": "chef"})).status_code == 200
    for preset in ("coast", "dunes", "blank"):
        body = {"kind": "background", "background": preset}
        assert (await viewer.post(plain, json=body)).status_code == 403
        assert (await owner.post(plain, json=body)).status_code == 200
        current = (await viewer.get(plain)).json()
        assert current["background"] == preset
        assert current["icon"] == "chef"
    assert (
        await owner.post(plain, json={"kind": "background", "background": "bad"})
    ).status_code == 422
    assert (await owner.get(plain)).json()["background"] == "blank"
    assert (await owner.get(original)).json()["background"] == "mountains"


async def _tree_flow(owner: httpx.AsyncClient, viewer: httpx.AsyncClient) -> None:
    _, _, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"

    async def create_tree(name: str) -> str:
        product = (await owner.post(f"{root}/products", json={"name": name})).json()
        return f"{root}/products/{product['id']}/tree"

    url = await create_tree("Kitchen")
    other = await create_tree("Office")
    assert (await viewer.get(url)).status_code == 401
    invite = await owner.post(f"{root}/invitations", json={"role": "viewer"})
    key = Authenticator()
    await _enroll(viewer, invite.json()["token"], "Viewer", key)
    assert (await _sign_in(viewer, key)).status_code == 204
    assert (await viewer.post(url, json={"kind": "icon", "icon": "chef"})).status_code == 403

    async def change(kind: str, **fields: str | None) -> str:
        response = await owner.post(url, json={"kind": kind, **fields})
        assert response.status_code == 200, response.text
        return response.json()["id"]

    await change("icon", icon="chef")
    first = await change("release", name="v1")
    second = await change("release", name="v2")
    epic = await change("epic", name="Ordering", release_id=first)
    feature = await change("feature", name="Checkout", epic_id=epic, release_id=first)
    for _ in range(2):
        assert await change("plan_feature", feature_id=feature, release_id=second) == feature
    empty = (await viewer.get(url)).json()
    assert empty["icon"] == "chef"
    assert empty["pbis"] == []
    for collection in ("epics", "features"):
        (branch,) = empty[collection]
        assert sorted(branch["release_ids"]) == sorted([first, second])
    draft = await change("pbi", name="  Pay  ", feature_id=feature, release_id=None)
    await change("pbi", name="Ship", feature_id=feature, release_id=first)
    saved = (await owner.get(url)).json()
    assert saved["pbis"][0] == {
        "name": "Pay",
        "id": draft,
        "priority": 1,
        "feature_id": feature,
        "release_id": None,
    }
    assert saved["pbis"][1]["release_id"] == first
    foreign = (await owner.post(other, json={"kind": "release", "name": "Private"})).json()["id"]
    for body in (
        {"kind": "pbi", "name": "Skip", "release_id": first},
        {"kind": "epic", "name": "Invalid", "feature_id": feature, "release_id": first},
        {"kind": "icon", "icon": "unknown"},
    ):
        assert (await owner.post(url, json=body)).status_code == 422
    for target, body in (
        (url, {"kind": "feature", "name": "Wrong", "epic_id": epic, "release_id": foreign}),
        (url, {"kind": "pbi", "name": "Wrong", "feature_id": epic, "release_id": first}),
        (other, {"kind": "plan_epic", "epic_id": epic, "release_id": foreign}),
        (other, {"kind": "pbi", "name": "Hidden", "feature_id": feature, "release_id": foreign}),
    ):
        assert (await owner.post(target, json=body)).status_code == 404
    assert (await viewer.get(url)).json() == saved
    assert (await owner.get(other)).json()["pbis"] == []
    await _specification_flow(owner, viewer, url, other, draft, saved["pbis"][1]["id"])


async def _specification_flow(
    owner: httpx.AsyncClient,
    viewer: httpx.AsyncClient,
    tree: str,
    other: str,
    pbi: str,
    sibling: str,
) -> None:
    path = f"/pbis/{pbi}/specification"
    url = tree + path
    assert (await owner.get(other + path)).status_code == 404
    empty = (await viewer.get(url)).json()
    assert empty["revision"] == 0
    assert empty["tasks"] == []
    spec = {
        "kind": "specification",
        "revision": 0,
        "goal": "Prevent overselling",
        "scope": "",
        "rules": "One portion",
        "examples": "One success. One conflict.",
        "questions": "",
        "criteria": [
            {"id": None, "text": "Return success"},
            {"id": None, "text": "Return conflict"},
        ],
    }
    assert (await viewer.put(url, json=spec)).status_code == 403
    assert (await owner.put(other + path, json=spec)).status_code == 404
    assert (await owner.put(url, json={**spec, "status": "ready"})).status_code == 422
    saved = (await owner.put(url, json=spec)).json()
    assert saved["revision"] == 1
    assert saved["tasks"] == []
    assert saved["examples"] == spec["examples"]
    first, second = saved["criteria"]
    assert first["id"] != second["id"]
    task = {
        "kind": "task",
        "revision": 1,
        "id": None,
        "name": "Reserve",
        "change": "Reserve once",
        "limits": "No billing",
        "criterion_ids": [first["id"]],
    }
    assert (await viewer.put(url, json=task)).status_code == 403
    assert (
        await owner.put(f"{tree}/pbis/{sibling}/specification", json={**task, "revision": 0})
    ).status_code == 409
    created = (await owner.put(url, json=task)).json()
    task_id = created["tasks"][0]["id"]
    assert (await owner.put(url, json=task)).status_code == 409
    assert (
        await owner.put(
            url, json={**task, "revision": 2, "name": "Reject", "criterion_ids": [second["id"]]}
        )
    ).status_code == 200
    assert (
        await owner.put(url, json={**task, "revision": 3, "id": task_id, "limits": "Keep receipts"})
    ).status_code == 200
    assert (
        await owner.put(url, json={**spec, "revision": 4, "criteria": [first, first]})
    ).status_code == 409
    assert (
        await owner.put(
            url,
            json={
                **spec,
                "revision": 4,
                "criteria": [{**first, "text": "Return conflict"}, second],
            },
        )
    ).status_code == 200
    current = (await viewer.get(url)).json()
    assert current["revision"] == 5
    assert current["criteria"] == [{**first, "text": "Return conflict"}, second]
    tasks = {item["id"]: item for item in current["tasks"]}
    a = tasks.pop(task_id)
    (b,) = tasks.values()
    assert a["name"] == "Reserve"
    assert b["name"] == "Reject"
    assert a["limits"] == "Keep receipts"
    assert a["criterion_ids"] == [first["id"]]
    assert b["criterion_ids"] == [second["id"]]
    snapshot = (await viewer.get(tree)).json()
    assert {t["id"]: t["pbi_id"] for t in snapshot["tasks"]} == {task_id: pbi, b["id"]: pbi}
    assert snapshot["pbis"][0]["id"] == pbi
    assert snapshot["pbis"][0]["priority"] == 1


async def _assignment_flow(owner: httpx.AsyncClient, viewer: httpx.AsyncClient) -> None:
    _, _, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"

    async def tree(name: str) -> str:
        product = (await owner.post(f"{root}/products", json={"name": name})).json()
        return f"{root}/products/{product['id']}/tree"

    url = await tree("Shop")
    other = await tree("Office")

    async def create(kind: str, name: str, **fields: str) -> str:
        response = await owner.post(url, json={"kind": kind, "name": name, **fields})
        assert response.status_code == 200, response.text
        return response.json()["id"]

    first = await create("release", "v1")
    second = await create("release", "v2")
    foreign = (await owner.post(other, json={"kind": "release", "name": "Elsewhere"})).json()["id"]
    epic = await create("epic", "Orders", release_id=first)
    feature = await create("feature", "Checkout", release_id=first, epic_id=epic)
    ids = [
        await create("pbi", name, feature_id=feature, release_id=first) for name in ("A", "B", "C")
    ]
    target = f"{url}/pbis/{ids[2]}/release"
    move = {"expected_release_id": first, "release_id": second}
    invite = await owner.post(f"{root}/invitations", json={"role": "viewer"})
    key = Authenticator()
    await _enroll(viewer, invite.json()["token"], "Viewer", key)
    assert (await _sign_in(viewer, key)).status_code == 204
    before = (await owner.get(url)).json()
    assert (await viewer.put(target, json=move)).status_code == 403
    assert (await owner.put(target, json={"release_id": second})).status_code == 422
    assert (await owner.put(target, json={**move, "release_id": foreign})).status_code == 404
    assert (await owner.put(f"{other}/pbis/{ids[2]}/release", json=move)).status_code == 404
    assert (await owner.get(url)).json() == before

    assert (await owner.put(target, json=move)).status_code == 204
    moved = (await viewer.get(url)).json()
    assert moved["pbis"] == [*before["pbis"][:2], {**before["pbis"][2], "release_id": second}]
    for collection in ("epics", "features"):
        assert set(moved[collection][0]["release_ids"]) == {first, second}
    stale = await owner.put(target, json={**move, "release_id": None})
    assert stale.status_code == 409
    assert stale.json()["code"] == "assignment_changed"
    assert (await owner.get(url)).json() == moved
    for previous, destination in ((second, second), (second, None), (None, first)):
        response = await owner.put(
            target, json={"expected_release_id": previous, "release_id": destination}
        )
        assert response.status_code == 204
        assert (await owner.get(url)).json()["pbis"][2]["release_id"] == destination

    async with engine.connect() as connection:
        history = await connection.execute(
            text(
                "SELECT pbi_id, previous_release_id, release_id FROM pbi_release_changes ORDER BY id"
            )
        )
        item = UUID(ids[2])
        assert history.all() == [
            (item, UUID(first), UUID(second)),
            (item, UUID(second), None),
            (item, None, UUID(first)),
        ]


async def _sprint_flow(owner: httpx.AsyncClient, viewer: httpx.AsyncClient) -> None:
    _, _, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"

    async def product(name: str) -> str:
        result = await owner.post(f"{root}/products", json={"name": name})
        return f"{root}/products/{result.json()['id']}"

    url = await product("Shop")
    other = await product("Office")
    tree = f"{url}/tree"
    endpoint = f"{tree}/sprints"

    async def create(kind: str, name: str, **fields: str | None) -> str:
        result = await owner.post(tree, json={"kind": kind, "name": name, **fields})
        assert result.status_code == 200, result.text
        return result.json()["id"]

    async def work(name: str) -> str:
        release = await create("release", name)
        epic = await create("epic", name, release_id=release)
        feature = await create("feature", "Checkout", epic_id=epic, release_id=release)
        return await create("pbi", name, feature_id=feature, release_id=release)

    a = await work("Orders")
    b = await work("Payments")
    detail = f"{tree}/pbis/{a}/specification"
    task = {
        "kind": "task",
        "id": None,
        "revision": 0,
        "name": "Reserve",
        "change": "Hold one portion",
        "limits": "No billing",
        "criterion_ids": [],
    }
    saved = (await owner.put(detail, json=task)).json()
    assert saved["tasks"][0]["change"] == task["change"]
    before = (await owner.get(tree)).json()
    assert before["sprints"] == []
    sprint = (await owner.post(endpoint, json={"name": " First "})).json()
    second = (await owner.post(endpoint, json={"name": "Second"})).json()
    assert sprint["name"] == "First"
    assert (await owner.post(endpoint, json={"name": "first"})).status_code == 409
    invite = await owner.post(f"{root}/invitations", json={"role": "viewer"})
    key = Authenticator()
    await _enroll(viewer, invite.json()["token"], "Viewer", key)
    assert (await _sign_in(viewer, key)).status_code == 204
    assert (await viewer.post(endpoint, json={"name": "Private"})).status_code == 403

    path = f"/pbis/{a}/sprint"
    add = {"sprint_id": sprint["id"], "included": True}
    other_add = {"sprint_id": second["id"], "included": True}
    assert (await viewer.put(tree + path, json=add)).status_code == 403
    assert (await owner.put(other + "/tree" + path, json=add)).status_code == 404
    foreign = (await owner.post(other + "/tree/sprints", json={"name": "Private"})).json()
    assert (
        await owner.put(tree + path, json={**add, "sprint_id": foreign["id"]})
    ).status_code == 404
    for pbi in (a, b, a):
        assert (await owner.put(f"{tree}/pbis/{pbi}/sprint", json=add)).status_code == 204
    assert (await owner.put(tree + path, json=other_add)).status_code == 409
    planned = (await viewer.get(tree)).json()
    assert sorted(planned["sprints"][0]["pbi_ids"]) == sorted([a, b])
    assert planned["pbis"] == before["pbis"]
    remove = {**add, "included": False}
    assert (await viewer.put(tree + path, json=remove)).status_code == 403
    for _ in range(2):
        assert (await owner.put(tree + path, json=remove)).status_code == 204
    assert (await owner.put(tree + path, json=other_add)).status_code == 204
    assert (await owner.put(tree + path, json=remove)).status_code == 409
    after = (await owner.get(tree)).json()
    assert after["sprints"] == [{**sprint, "pbi_ids": [b]}, {**second, "pbi_ids": [a]}]
    assert after["pbis"] == before["pbis"]
    assert after["tasks"] == before["tasks"]
    assert (await viewer.get(detail)).json() == saved
    release = before["pbis"][0]["release_id"]
    assert (
        await owner.put(
            f"{tree}/pbis/{a}/release", json={"expected_release_id": release, "release_id": None}
        )
    ).status_code == 204
    assert (await owner.get(tree)).json()["sprints"] == after["sprints"]


async def _backlog_flow(owner: httpx.AsyncClient, viewer: httpx.AsyncClient) -> None:
    _, _, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"

    async def product(name: str) -> str:
        result = await owner.post(f"{root}/products", json={"name": name})
        return f"{root}/products/{result.json()['id']}"

    url = await product("Shop")
    other = await product("Office")
    tree = f"{url}/tree"
    endpoint = f"{tree}/backlog"

    async def create(kind: str, name: str, **fields: str | None) -> str:
        result = await owner.post(tree, json={"kind": kind, "name": name, **fields})
        assert result.status_code == 200, result.text
        return result.json()["id"]

    release = await create("release", "First")

    async def branch(name: str) -> str:
        epic = await create("epic", name, release_id=release)
        return await create("feature", "Checkout", release_id=release, epic_id=epic)

    first = await branch("Store")
    second = await branch("Delivery")
    for title, feature, scope in (
        ("D", second, None),
        ("C", first, release),
        ("B", second, release),
        ("A", first, release),
    ):
        await create("pbi", title, feature_id=feature, release_id=scope)

    async def order() -> list[Draft]:
        rows = TreeSnapshot.model_validate((await owner.get(tree)).json()).pbis
        return sorted(rows, key=lambda row: row.priority, reverse=True)

    before = await order()
    assert [row.name for row in before] == list("ABCD")

    def swap(rows: list[Draft], x: int, y: int) -> dict[str, object]:
        return {
            key: rows[index].model_dump(mode="json", include={"id", "priority", "release_id"})
            for key, index in (("item", x), ("neighbor", y))
        }

    change = swap(before, 0, 2)
    invite = await owner.post(f"{root}/invitations", json={"role": "viewer"})
    key = Authenticator()
    await _enroll(viewer, invite.json()["token"], "Viewer", key)
    assert (await _sign_in(viewer, key)).status_code == 204
    assert (await viewer.put(endpoint, json=change)).status_code == 403
    assert (await owner.put(f"{other}/tree/backlog", json=change)).status_code == 404
    assert (await owner.put(endpoint, json=swap(before, 0, 0))).status_code == 422
    assert await order() == before
    assert (await owner.put(endpoint, json=change)).status_code == 204
    moved = await order()
    assert [r.name for r in moved] == list("CBAD")
    assert moved[1] == before[1]
    assert moved[3] == before[3]
    assert (await owner.put(endpoint, json=change)).status_code == 409
    assert await order() == moved
    assert (await owner.put(endpoint, json=swap(moved, 3, 2))).status_code == 204
    final = await order()
    assert [r.name for r in final] == list("CBDA")
    assert final[2].release_id is None
    assert {r.id: (r.feature_id, r.release_id) for r in final} == {
        r.id: (r.feature_id, r.release_id) for r in before
    }


@pytest.mark.integration
def test_operator_enrollment_rollback() -> None:
    """A failed workspace write preserves the operator grant but consumes the challenge."""

    def operator_grant() -> str:
        result = subprocess.run(
            [sys.executable, "-m", "app.identity.operator", "bootstrap"],
            capture_output=True,
            check=True,
            text=True,
        )
        return result.stdout.strip()

    enroll = enrollment.enroll

    async def reject(db: AsyncSession, account_id: UUID, invitation: Invitation | None) -> None:
        await enroll(db, account_id, invitation)
        await db.flush()
        raise IdentityConflict()

    async def verify() -> None:
        await _clear_identity()
        try:
            grant = await asyncio.to_thread(operator_grant)
            async with _client() as client:
                key = Authenticator()
                ceremony, options = await _start(
                    client, "registration", {"token": grant, "name": "Owner"}
                )
                proof = {"ceremony_id": ceremony, "credential_json": key.attestation(options)}
                path = "/api/auth/registration/verify"
                with patch.object(enrollment, "enroll", reject):
                    rejected = await client.post(path, json=proof)
                assert rejected.status_code == 409
                assert rejected.json()["code"] == "identity_conflict"
                async with AsyncSession(engine) as db:
                    assert await db.scalar(select(Workspace.id)) is None
                    assert await db.get(Grant, digest(grant)) is not None
                assert (await client.post(path, json=proof)).status_code == 400
                await _enroll(client, grant, "Owner", key)
                async with AsyncSession(engine) as db:
                    assert await db.get(Grant, digest(grant)) is None
                assert (await _sign_in(client, key)).status_code == 204
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(verify())


async def _clear_identity() -> None:
    async with engine.begin() as connection:
        tables = ", ".join(sorted(Base.metadata.tables))
        await connection.execute(text(f"TRUNCATE {tables}"))


@pytest.mark.integration
@pytest.mark.parametrize(
    "flow",
    [
        "workspace",
        "products",
        "background",
        "tree",
        "assignment",
        "backlog",
        "sprint",
        "roles",
        "transaction",
        "assertion",
        "recovery",
    ],
)
def test_identity_boundary(flow: str) -> None:
    """Exercise one isolated authorization or account lifecycle scenario."""

    async def verify() -> None:
        await _clear_identity()
        try:
            async with _client() as first, _client() as second:
                match flow:
                    case "workspace":
                        await _workspace_flow(first, second)
                    case "products":
                        await _product_flow(first, second)
                    case "background":
                        await _background_flow(first, second)
                    case "tree":
                        await _tree_flow(first, second)
                    case "assignment":
                        await _assignment_flow(first, second)
                    case "backlog":
                        await _backlog_flow(first, second)
                    case "sprint":
                        await _sprint_flow(first, second)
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


@pytest.mark.integration
def test_identity_events(capsys: pytest.CaptureFixture[str]) -> None:
    """Concurrent requests keep verified actors and workspace decisions isolated."""

    async def verify() -> None:
        await _clear_identity()
        try:
            async with _client() as owner, _client() as viewer, _client() as anonymous:
                await _check_identity_events(owner, viewer, anonymous, capsys)
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(verify())


async def _check_identity_events(
    owner: httpx.AsyncClient,
    viewer: httpx.AsyncClient,
    anonymous: httpx.AsyncClient,
    capsys: pytest.CaptureFixture[str],
) -> None:
    _, owner_id, workspace, cookie = await _bootstrap(owner)
    path = f"/api/workspaces/{workspace}"
    invitation = await owner.post(f"{path}/invitations", json={"role": "viewer"})
    grant = invitation.json()["token"]
    key = Authenticator()
    await _enroll(viewer, grant, "private@example.test", key)
    ceremony, options = await _start(viewer, "sign-in")
    failed = await viewer.post(
        "/api/auth/sign-in/verify",
        json={"ceremony_id": ceremony, "credential_json": key.assertion(options, verified=False)},
    )
    assert failed.status_code == 400
    signed_in = await _sign_in(viewer, key)
    viewer_id = (await viewer.get("/api/auth/session")).json()["account"]["id"]
    setup = capsys.readouterr().out
    assert cookie not in setup
    assert grant not in setup
    assert "private@example.test" not in setup
    assert _encode(key.identifier) not in setup
    events = {e["correlation"]["request_id"]: e for e in map(json.loads, setup.splitlines())}
    assert not {"initiator", "actor", "user"}.intersection(events[failed.headers["X-Request-ID"]])
    sign_in = events[signed_in.headers["X-Request-ID"]]
    assert sign_in["actor"]["id"] == viewer_id
    assert sign_in["actor"]["authentication_method"] == "passkey"
    allowed, denied, unsigned = await asyncio.gather(
        owner.get(path),
        viewer.patch(path, json={"name": "private-marker"}),
        anonymous.get(path, headers={"X-User-ID": viewer_id}),
    )
    removed = await owner.delete(f"{path}/members/{viewer_id}")
    hidden = await viewer.get(path)
    output = capsys.readouterr().out
    assert cookie not in output
    assert "private-marker" not in output
    lines = output.splitlines()
    assert len(lines) == 5
    events = {e["correlation"]["request_id"]: e for e in map(json.loads, lines)}
    for response, account, operation in (
        (allowed, str(owner_id), "workspace.read"),
        (denied, viewer_id, "workspace.rename"),
        (removed, str(owner_id), "workspace.member.remove"),
        (hidden, viewer_id, "workspace.read"),
    ):
        event = events[response.headers["X-Request-ID"]]
        assert event["operation"]["name"] == operation
        for field_name in ("initiator", "actor", "user"):
            assert event[field_name]["id"] == account
    authorized = events[allowed.headers["X-Request-ID"]]["domain"]
    assert authorized["workspace"] == {"id": workspace, "role": "owner"}
    assert authorized["authorization"] == {
        "permission": "read_content",
        "outcome": "granted",
    }
    rejected = events[denied.headers["X-Request-ID"]]["domain"]
    assert rejected["workspace"] == {"id": workspace, "role": "viewer"}
    assert rejected["authorization"] == {
        "permission": "edit_content",
        "outcome": "denied",
    }
    assert events[removed.headers["X-Request-ID"]]["domain"]["membership"]["member_id"] == viewer_id
    concealed = events[hidden.headers["X-Request-ID"]]
    assert concealed["domain"] == {
        "authorization": {"permission": "read_content", "outcome": "denied"}
    }
    unidentified = events[unsigned.headers["X-Request-ID"]]
    assert unidentified["operation"]["name"] == "workspace.read"
    assert not {"initiator", "actor", "user", "domain"}.intersection(unidentified)


@pytest.mark.integration
def test_workspace_export(collector: dict[str, list[bytes]]) -> None:
    """Only the OTLP event body carries the verified high-cardinality identities."""

    async def seed() -> tuple[UUID, str, str]:
        await _clear_identity()
        try:
            async with _client() as owner:
                _, account, workspace, token = await _bootstrap(owner)
                return account, workspace, token
        finally:
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        account, workspace, token = asyncio.run(seed())
        with TestClient(app, base_url=ORIGIN) as client:
            client.cookies.set(COOKIE, token)
            assert client.portal is not None
            try:
                # The owner may manage members, but cannot remove the last owner.
                response = client.delete(
                    f"/api/workspaces/{workspace}/members/{account}", headers={"Origin": ORIGIN}
                )
                assert response.status_code == 409
            finally:
                client.portal.call(_clear_identity)
    records = [
        record
        for data in collector["/v1/logs"]
        for resource in ExportLogsServiceRequest.FromString(data).resource_logs
        for scope in resource.scope_logs
        for record in scope.log_records
    ]
    [record] = records
    event = json.loads(record.body.string_value)
    assert event["domain"]["authorization"] == {
        "permission": "manage_members",
        "outcome": "granted",
    }
    assert event["error"]["code"] == "last_owner_required"
    assert event["actor"]["id"] == str(account)
    assert event["domain"]["workspace"]["id"] == workspace
    assert event["correlation"]["request_id"] == response.headers["X-Request-ID"]
    assert event["correlation"]["trace_id"] == record.trace_id.hex()
    assert event["correlation"]["span_id"] == record.span_id.hex()
    for path in ("/v1/metrics", "/v1/traces"):
        payload = b"".join(collector[path])
        assert str(account).encode() not in payload
        assert workspace.encode() not in payload
    assert token.encode() not in b"".join(
        batch for batches in collector.values() for batch in batches
    )
