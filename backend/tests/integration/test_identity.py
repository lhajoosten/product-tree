"""Verify actual WebAuthn proofs and workspace authorization against PostgreSQL."""

import asyncio
import json
import subprocess
import sys
from datetime import timedelta
from unittest.mock import patch
from uuid import UUID

import httpx
import pytest
from app.main import app
from app.modules.identity.contracts import Invitation
from app.modules.identity.entities import Grant, RecoveryNotice, Session
from app.modules.identity.exceptions import IdentityConflict
from app.modules.identity.grants import deactivate, issue_recovery, restore
from app.modules.identity.secrets import (
    FRESH_LIMIT,
    IDLE_LIMIT,
    RECOVERY_LIMIT,
    SESSION_LIMIT,
    digest,
    now,
)
from app.modules.workspaces import enrollment
from app.modules.workspaces.access import workspace_operation
from app.modules.workspaces.entities import Membership, Workspace
from app.platform.config import settings
from app.platform.database import transaction
from fastapi.testclient import TestClient
from opentelemetry.proto.collector.logs.v1.logs_service_pb2 import ExportLogsServiceRequest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from .browser import (
    COOKIE,
    ORIGIN,
    Authenticator,
    _bootstrap,
    _clear_identity,
    _client,
    _encode,
    _enroll,
    _sign_in,
    _start,
)
from .database import engine


async def _profile_flow(owner: httpx.AsyncClient, other: httpx.AsyncClient) -> None:
    key, account_id, first, _ = await _bootstrap(owner)
    second = (await owner.post("/api/workspaces/", json={"name": "Second"})).json()["id"]
    path = "/api/accounts/me"
    body = {"name": "  New name  ", "expected_account_id": str(account_id)}
    assert (await other.patch(path, json=body)).status_code == 401
    assert (
        await owner.patch(path, json=body, headers={"Origin": "https://other.example.test"})
    ).status_code == 403
    invitation = await owner.post(f"/api/workspaces/{first}/invitations", json={"role": "viewer"})
    viewer = Authenticator()
    await _enroll(other, invitation.json()["token"], "Viewer", viewer)
    assert (await _sign_in(other, viewer)).status_code == 204
    assert (await other.patch(path, json=body)).status_code == 409
    current = (await other.get("/api/auth/session")).json()["account"]
    assert current["name"] == "Viewer"
    removed = await owner.delete(f"/api/workspaces/{first}/members/{current['id']}")
    assert removed.status_code == 204
    own = {"name": "Former viewer", "expected_account_id": current["id"]}
    assert (await other.patch(path, json=own)).status_code == 204
    session = (await other.get("/api/auth/session")).json()
    assert session["account"]["name"] == "Former viewer"
    assert session["workspaces"] == []
    assert (await other.delete("/api/auth/session")).status_code == 204
    assert (await owner.get("/api/auth/session")).json()["account"]["name"] == "Owner"
    saved = await owner.patch(path, json=body)
    assert saved.status_code == 204
    assert saved.headers["Cache-Control"] == "no-store"
    assert (await _sign_in(other, key)).status_code == 204
    expected = {"id": str(account_id), "name": "New name"}
    assert (await other.get("/api/auth/session")).json()["account"] == expected
    for workspace in (first, second):
        assert (await owner.get(f"/api/workspaces/{workspace}/members")).json() == [
            {**expected, "role": "owner"}
        ]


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


async def _canonical_values(owner: httpx.AsyncClient) -> None:
    """Verify wire validation and raw database values independently of ORM conversion."""
    _, _, workspace, _ = await _bootstrap(owner)
    path = f"/api/workspaces/{workspace}/invitations"
    assert (await owner.post(path, json={"role": "OWNER"})).status_code == 422
    invite = await owner.post(path, json={"role": "editor"})
    assert invite.status_code == 201
    invalid = await owner.post(
        "/api/auth/registration/options",
        json={**invite.json(), "purpose": "invite", "name": "Editor"},
    )
    assert invalid.status_code == 422
    await _start(owner, "sign-in")
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT role FROM workspace_memberships")) == "owner"
        assert await db.scalar(text("SELECT kind FROM identity_grants")) == "invite"
        assert await db.scalar(text("SELECT role FROM identity_grants")) == "editor"
        assert (
            await db.scalar(text("SELECT kind FROM webauthn_ceremonies WHERE kind = 'sign_in'"))
            == "sign_in"
        )
    for statement in (
        "UPDATE workspace_memberships SET role = 'OWNER'",
        "UPDATE identity_grants SET role = 'admin'",
        "UPDATE identity_grants SET kind = 'unknown'",
        "UPDATE identity_grants SET kind = 'recovery'",
        "UPDATE webauthn_ceremonies SET kind = 'SIGN_IN'",
    ):
        with pytest.raises(IntegrityError) as rejected:
            async with engine.begin() as db:
                await db.execute(text(statement))
        assert getattr(rejected.value.orig, "sqlstate", None) == "23514"


async def _workspace_transaction(client: httpx.AsyncClient) -> None:
    """A second database connection can lock a workspace only outside a protected write."""
    _, account_id, workspace, token = await _bootstrap(client)
    workspace_id = UUID(workspace)
    probe = (
        select(Workspace.id).where(Workspace.id == workspace_id).with_for_update(skip_locked=True)
    )
    async with AsyncSession(engine) as db, AsyncSession(engine) as observer:
        for permission in ("edit_content", "manage_members"):
            async with workspace_operation(db, token, workspace_id, permission) as access:
                assert access.account_id == account_id
                assert access.workspace_id == workspace_id
                assert access.role == "owner"
                async with transaction(observer):
                    assert await observer.scalar(probe) is None
            assert not db.in_transaction()
        async with (
            workspace_operation(db, token, workspace_id, "read_content"),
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
        assert member.role == "editor"
        pending = tasks.create_task(editor.patch(path, json={"name": "Stale"}))
        blocked = text(
            "SELECT EXISTS (SELECT FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid)))"
        )
        async with asyncio.timeout(5):
            while not await db.scalar(blocked):
                assert not pending.done()
                await asyncio.sleep(0.01)
        member.role = "viewer"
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


@pytest.mark.integration
def test_operator_enrollment_rollback() -> None:
    """A failed workspace write preserves the operator grant but consumes the challenge."""

    def operator_grant() -> str:
        result = subprocess.run(
            [sys.executable, "-m", "app.operator", "bootstrap"],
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


@pytest.mark.integration
@pytest.mark.parametrize(
    "flow",
    [
        "profile",
        "workspace",
        "roles",
        "canonical_values",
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
                    case "profile":
                        await _profile_flow(first, second)
                    case "workspace":
                        await _workspace_flow(first, second)
                    case "roles":
                        await _different_roles(first, second)
                    case "canonical_values":
                        await _canonical_values(first)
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
    directory = await owner.get(f"{path}/members")
    removed = await owner.delete(f"{path}/members/{viewer_id}")
    hidden = await viewer.get(path)
    output = capsys.readouterr().out
    assert cookie not in output
    assert "private-marker" not in output
    lines = output.splitlines()
    assert len(lines) == 6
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
    assert events[directory.headers["X-Request-ID"]]["domain"]["authorization"] == {
        "permission": "list_members",
        "outcome": "granted",
    }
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


@pytest.mark.integration
def test_operator_recovery() -> None:
    """Issue a one-use recovery token through the deployed operator process."""

    def recover(account: UUID) -> str:
        result = subprocess.run(
            [
                sys.executable,
                "-m",
                "app.operator",
                "recover",
                str(account),
                "--verified-address",
                "owner@example.com",
            ],
            capture_output=True,
            check=True,
            text=True,
            timeout=15,
        )
        (token,) = result.stdout.splitlines()
        assert token
        if token in result.stderr:
            pytest.fail("Recovery token leaked to diagnostics")
        return token

    async def verify() -> None:
        await _clear_identity()
        try:
            async with _client() as client:
                _, account, _, _ = await _bootstrap(client)
                token = await asyncio.to_thread(recover, account)
                await _start(client, "registration", {"token": token, "purpose": "recovery"})
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(verify())
