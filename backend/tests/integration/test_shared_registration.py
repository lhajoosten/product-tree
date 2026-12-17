"""Shared setup never issues sessions or admits partially registered accounts."""

import asyncio
from base64 import b32decode
from collections.abc import Awaitable, Callable
from datetime import timedelta
from hashlib import sha256
from pathlib import Path
from unittest.mock import AsyncMock, patch
from uuid import UUID

import pytest
from app.modules.authn.entities import Grant
from app.modules.authn.proofs.grants import bootstrap
from app.modules.authn.secrets import issue_secret, now
from app.modules.authz.public import Role
from app.modules.workspaces.entities import Membership
from app.platform.config import settings
from app.platform.database import transaction
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.twofactor.totp import TOTP
from httpx import AsyncClient
from pydantic import SecretStr
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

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

PATH = "/api/auth/setup"
EMAIL = "owner@example.org"


async def _owner(send: AsyncMock) -> None:
    async with AsyncSession(engine) as db, transaction(db):
        grant = {"token": await bootstrap(db), "name": "First"}
    async with _client() as browser, _client() as other:
        assert (await browser.post("/api/auth/registration/options", json=grant)).status_code == 400
        state = (await browser.post(PATH + "/start", json=grant)).json()
        assert state["workspace"] == "Personal workspace"
        assert state["role"] == "owner"
        ref = {"id": state["id"]}
        assert (await browser.post(PATH + "/passkey/options", json=ref)).status_code == 400
        assert (
            await browser.post(PATH + "/email", json={**ref, "email": EMAIL})
        ).status_code == 204
        assert send.await_args
        body = {**ref, "code": send.await_args.args[1]}
        assert len(body["code"]) == 8
        assert (await other.post(PATH + "/confirm", json=body)).status_code == 400
        assert (await browser.post(PATH + "/confirm", json=body)).status_code == 204
        assert (await browser.post(PATH + "/confirm", json=body)).status_code == 400
        assert (await browser.post(PATH + "/status")).json()["phase"] == "method"
        assert (await browser.get("/api/auth/session")).status_code == 401
        await _start(browser, "setup/passkey", ref)
        legacy_id, legacy_options = await _start(browser, "setup/passkey", ref)
        legacy_finish = {
            "ceremony_id": legacy_id,
            "credential_json": Authenticator().attestation(legacy_options),
        }
        assert (
            await browser.post("/api/auth/registration/verify", json=legacy_finish)
        ).status_code == 400
        key = Authenticator()
        identifier, options = await _start(browser, "setup/passkey", ref)
        finish = {**ref, "ceremony_id": identifier, "credential_json": key.attestation(options)}
        results = await asyncio.gather(
            *(browser.post(PATH + "/passkey/verify", json=finish) for _ in range(2))
        )
        assert sorted(r.status_code for r in results) == [200, 400]
        assert len(next(r for r in results if r.status_code == 200).json()["codes"]) == 10
        assert (await browser.post(PATH + "/status")).json() is None
        assert (await browser.get("/api/auth/session")).status_code == 401
        assert (await _sign_in(browser, key)).status_code == 204


async def _prove(browser: AsyncClient, send: AsyncMock, grant: dict[str, str]) -> dict[str, str]:
    start = await browser.post(PATH + "/start", json={**grant, "name": "Invited"})
    assert start.status_code == 200
    assert all(
        value in start.headers["Set-Cookie"]
        for value in ("HttpOnly", "SameSite=strict", "Secure", "Path=/")
    )
    ref = {"id": start.json()["id"]}
    email = {**ref, "email": EMAIL}
    assert (await browser.post(PATH + "/email", json=email)).status_code == 204
    assert send.await_args
    proof = {**ref, "code": send.await_args.args[1]}
    assert (await browser.post(PATH + "/confirm", json=proof)).status_code == 204
    return ref


async def _outstanding(owner: AsyncClient, workspace: str, role: Role) -> dict[str, str]:
    """Reproduce an unaddressed, mail-required grant issued before migration 0022."""
    account = (await owner.get("/api/auth/session")).json()["account"]["id"]
    token, key = issue_secret()
    async with AsyncSession(engine) as db, transaction(db):
        db.add(
            Grant(
                digest=key,
                kind="invite",
                role=role,
                workspace_id=UUID(workspace),
                issuer_id=UUID(account),
                requires_email=True,
                expires_at=now() + timedelta(days=1),
            )
        )
    return {"token": token}


async def _invite(send: AsyncMock) -> None:
    async with _client() as owner, _client() as browser, _client() as other:
        with patch.object(settings, "email_backend", "smtp"):
            _, _, workspace, _ = await _bootstrap(owner)
            legacy = (
                await owner.post(
                    f"/api/workspaces/{workspace}/invitations", json={"role": "viewer"}
                )
            ).json()
        await _enroll(other, legacy["token"], "Legacy", Authenticator())
        grant = await _outstanding(owner, workspace, "editor")
        ref = await _prove(browser, send, grant)
        assert (await browser.get(f"/api/workspaces/{workspace}")).status_code == 401
        setup = (await browser.post(PATH + "/authenticator", json=ref)).json()
        app = TOTP(b32decode(setup["secret"]), 6, hashes.SHA1(), 30)
        timestamp = now()
        password = "a secret phrase for testing 274"
        finish = {
            **ref,
            "setup_id": setup["setup_id"],
            "password": password,
            "code": app.generate(int(timestamp.timestamp())).decode(),
        }
        with patch(
            "app.modules.authn.proofs.grants.now", return_value=timestamp + timedelta(days=2)
        ):
            assert (await browser.post(PATH + "/password", json=finish)).status_code == 400
        with patch("app.modules.authn.proofs.setup_methods.now", return_value=timestamp):
            valid = {
                app.generate(int(timestamp.timestamp()) + offset).decode()
                for offset in (-30, 0, 30)
            }
            invalid = next(
                value for value in ("000000", "111111", "222222", "333333") if value not in valid
            )
            assert (
                await browser.post(PATH + "/password", json={**finish, "code": invalid})
            ).status_code == 400
            assert (await browser.get("/api/auth/session")).status_code == 401
            assert len((await browser.post(PATH + "/password", json=finish)).json()["codes"]) == 10
        assert (await browser.get("/api/auth/session")).status_code == 401
        second = (await owner.post("/api/workspaces/", json={"name": "Shared"})).json()["id"]
        invitation = await _outstanding(owner, second, "viewer")
        ref = await _prove(browser, send, invitation)
        assert (await browser.post(PATH + "/status")).json()["phase"] == "existing"
        assert (await browser.post(PATH + "/authenticator", json=ref)).status_code == 409
        assert (await browser.post(PATH + "/accept", json=ref)).status_code == 401
        challenge = (
            await browser.post(
                "/api/auth/password/start",
                json={"email": EMAIL, "password": password, "purpose": "sign_in"},
            )
        ).json()
        later = timestamp + timedelta(seconds=30)
        with patch("app.modules.authn.methods.password_login.now", return_value=later):
            login = {
                **challenge,
                "purpose": "sign_in",
                "code": app.generate(int(later.timestamp())).decode(),
            }
            assert (await browser.post("/api/auth/password/verify", json=login)).status_code == 204
        assert len((await browser.get("/api/auth/session")).json()["workspaces"]) == 1
        assert (await browser.post(PATH + "/accept", json=ref)).status_code == 204
        session = (await browser.get("/api/auth/session")).json()
        assert {w["id"]: w["role"] for w in session["workspaces"]} == {
            workspace: "editor",
            second: "viewer",
        }
        assert session["account"]["name"] == "Invited"


async def _interrupted(send: AsyncMock) -> None:
    async with _client() as owner, _client() as browser, _client() as other:
        with patch.object(settings, "email_backend", "smtp"):
            _, _, workspace, _ = await _bootstrap(owner)
        invitation = await _outstanding(owner, workspace, "viewer")
        grant = {**invitation, "name": "Viewer"}
        with patch.object(settings, "email_backend", "smtp"):
            assert (
                await browser.post("/api/auth/registration/options", json=grant)
            ).status_code == 400
        state = (await browser.post(PATH + "/start", json=grant)).json()
        ref = {"id": state["id"]}
        assert (
            await browser.post(PATH + "/email", json={**ref, "email": EMAIL})
        ).status_code == 204
        assert send.await_args
        digits = send.await_args.args[1]
        wrong = {**ref, "code": "00000000" if digits != "00000000" else "11111111"}
        for expected in [400, 400, 400, 400, 429]:
            assert (await browser.post(PATH + "/confirm", json=wrong)).status_code == expected
        assert (
            await browser.post(PATH + "/confirm", json={**ref, "code": digits})
        ).status_code == 400
        resumed = await browser.post(PATH + "/start", json=grant)
        assert resumed.json()["id"] == ref["id"]
        assert "Set-Cookie" not in resumed.headers
        assert (
            await browser.post(PATH + "/email", json={**ref, "email": EMAIL})
        ).status_code == 204
        assert send.await_args
        replacement = {**ref, "code": send.await_args.args[1]}
        assert (await browser.post(PATH + "/confirm", json=replacement)).status_code == 204
        assert (
            await owner.post("/api/workspaces/accept-invitation", json=invitation)
        ).status_code == 400
        fresh = await _prove(other, send, invitation)
        assert fresh != ref
        assert (await browser.post(PATH + "/status")).json() is None
        assert (await browser.post(PATH + "/passkey/options", json=ref)).status_code == 400
        ceremony, options = await _start(other, "setup/passkey", fresh)
        async with engine.begin() as conn:
            await conn.execute(update(Membership).values(role="viewer"))
        finish = {
            **fresh,
            "ceremony_id": ceremony,
            "credential_json": Authenticator().attestation(options),
        }
        assert (await other.post(PATH + "/passkey/verify", json=finish)).status_code == 403
        assert (await other.get("/api/auth/session")).status_code == 401


@pytest.mark.parametrize("flow", [_owner, _invite, _interrupted])
@pytest.mark.integration
def test_shared_registration(flow: Callable[[AsyncMock], Awaitable[None]], tmp_path: Path) -> None:
    """Verify both shared setup methods and explicit acceptance by an existing account."""

    async def scenario() -> None:
        await _clear_identity()
        try:
            with patch("app.modules.authn.mail.send_verification", new_callable=AsyncMock) as send:
                await flow(send)
        finally:
            await _clear_identity()
            await engine.dispose()

    path = tmp_path / "blocked"
    path.write_text(sha256(b"blocked").hexdigest())
    with (
        patch.object(settings, "authenticator_key", SecretStr("ab" * 32)),
        patch.object(settings, "password_blocklist", str(path)),
        patch.object(settings, "auth_origin", ORIGIN),
        patch.object(settings, "email_backend", "console"),
    ):
        asyncio.run(scenario())
