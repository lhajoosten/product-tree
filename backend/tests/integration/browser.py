"""Shared browser authentication helpers for PostgreSQL scenarios."""

import json
from base64 import urlsafe_b64encode
from dataclasses import dataclass, field
from hashlib import sha256
from os import urandom
from typing import Any
from uuid import UUID

import cbor2
import httpx
from app.main import create_app
from app.modules.authn.proofs.grants import bootstrap
from app.platform.database import Base, transaction
from app.platform.http.database import get_database
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric.ec import (
    ECDSA,
    SECP256R1,
    EllipticCurvePrivateKey,
    generate_private_key,
)
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from .database import database, engine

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

    def attestation(self, options: dict[str, Any], *, verified: bool = True) -> str:
        """Create a valid none-format registration attestation."""
        self.user_handle = options["user"]["id"]
        public = self.key.public_key().public_numbers()
        cose = cbor2.dumps(
            {1: 2, 3: -7, -1: 1, -2: public.x.to_bytes(32, "big"), -3: public.y.to_bytes(32, "big")}
        )
        attested = bytes(16) + len(self.identifier).to_bytes(2, "big") + self.identifier + cose
        auth_data = (
            sha256(RP_ID.encode()).digest()
            + (b"\x45" if verified else b"\x41")
            + bytes(4)
            + attested
        )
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
    app = create_app()
    app.dependency_overrides[get_database] = lambda: database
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


async def _clear_identity() -> None:
    async with engine.begin() as connection:
        tables = ", ".join(sorted(Base.metadata.tables))
        await connection.execute(text(f"TRUNCATE {tables}"))
