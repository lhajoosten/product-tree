"""One-time code visibility and atomic backup replacement."""

import asyncio
from datetime import timedelta
from unittest.mock import patch
from uuid import UUID, uuid4

import pytest
from app.modules.identity.entities import Session
from app.modules.identity.exceptions import AuthenticationFailed
from app.modules.identity.recovery_codes import redeem_code
from app.modules.identity.secrets import now
from app.platform.config import settings
from app.platform.database import transaction
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from .browser import ORIGIN, _bootstrap, _clear_identity, _client
from .database import engine

PATH = "/api/accounts/me/recovery-codes"


async def _redeem(account: UUID, code: str) -> bool:
    try:
        async with AsyncSession(engine) as db, transaction(db):
            await redeem_code(db, account, code)
    except AuthenticationFailed:
        return False
    return True


async def _codes() -> list[str]:
    async with _client() as client:
        assert (await client.get(PATH)).status_code == 401
        _, account, _, _ = await _bootstrap(client)
        owner = {"expected_account_id": str(account), "generation": None}
        assert (
            await client.post(PATH, json={**owner, "expected_account_id": str(uuid4())})
        ).status_code == 409
        response = await client.post(PATH, json=owner)
        assert response.status_code == 200
        assert response.headers["Cache-Control"] == "no-store"
        codes = response.json()["codes"]
        version = response.json()["generation"]
        assert len(set(codes)) == 10
        assert (await client.post(PATH, json=owner)).status_code == 409
        assert (await client.get(PATH)).json() == {
            "account_id": str(account),
            "generation": version,
            "remaining": 10,
        }
        assert sorted(
            await asyncio.gather(_redeem(account, codes[0]), _redeem(account, codes[0]))
        ) == [False, True]
        assert (await client.get(PATH)).json()["remaining"] == 9
        response = await client.post(PATH, json={**owner, "generation": version})
        assert response.status_code == 200
        assert not await _redeem(account, codes[1])
        new = response.json()
        assert await _redeem(account, new["codes"][0].lower())
        async with engine.begin() as conn:
            await conn.execute(update(Session).values(verified_at=now() - timedelta(minutes=6)))
        assert (
            await client.post(PATH, json={**owner, "generation": new["generation"]})
        ).status_code == 403
        assert (await client.get(PATH)).json()["remaining"] == 9
        return codes + new["codes"]


@pytest.mark.integration
def test_recovery_codes(capsys: pytest.CaptureFixture[str]) -> None:
    """Check that the plaintext is never logged, retrieved or usable twice."""

    async def scenario() -> None:
        await _clear_identity()
        try:
            codes = await _codes()
            out, err = capsys.readouterr()
            assert all(code not in out + err for code in codes)
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(scenario())
