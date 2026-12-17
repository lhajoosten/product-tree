"""Read saved specifications through the same browser session as the explorer."""

import asyncio
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx
import pytest
from app.platform.config import settings
from scripts.specification_agent import SpecificationTarget, read_specification

from .browser import ORIGIN, Authenticator, _bootstrap, _clear_identity, _client, _enroll, _sign_in
from .database import engine


async def _create(owner: httpx.AsyncClient, viewer: httpx.AsyncClient) -> SpecificationTarget:
    _, _, workspace, _ = await _bootstrap(owner)
    root = f"/api/workspaces/{workspace}"
    invite = await owner.post(f"{root}/invitations", json={"role": "viewer"})
    key = Authenticator()
    await _enroll(viewer, invite.json()["token"], "Viewer", key)
    assert (await _sign_in(viewer, key)).status_code == 204
    product = (
        (await owner.post(f"{root}/products", json={"name": "Meal Picker"}))
        .raise_for_status()
        .json()["id"]
    )
    tree = f"{root}/products/{product}/tree"

    async def create(kind: str, name: str, **fields: str) -> str:
        data = {"kind": kind, "name": name, "release_id": None, **fields}
        return str((await owner.post(tree, json=data)).raise_for_status().json()["id"])

    epic = await create("epic", "Ordering")
    feature = await create("feature", "Reservations", epic_id=epic)
    pbi = await create("pbi", "Reserve a meal", feature_id=feature)
    target = SpecificationTarget(UUID(workspace), UUID(product), UUID(pbi))
    body = {
        "kind": "specification",
        "revision": 0,
        "goal": "Manage reservations",
        "scope": "Lunch",
        "rules": "Reservations close at 10:47.",
        "examples": "",
        "questions": "",
        "criteria": [{"id": None, "text": "Reject late reservations."}],
    }
    assert (await viewer.put(target.path, json=body)).status_code == 403
    (await owner.put(target.path, json=body)).raise_for_status()
    return target


async def _scenario() -> None:
    async with _client() as owner, _client() as viewer:
        target = await _create(owner, viewer)
        saved = await read_specification(viewer, target)
        assert saved.revision == 1
        assert saved.rules == "Reservations close at 10:47."
        assert saved.criteria[0].text == "Reject late reservations."
        sibling = await owner.post(
            f"/api/workspaces/{target.workspace}/products", json={"name": "Office"}
        )
        other_product = UUID(sibling.raise_for_status().json()["id"])
        for other in (
            SpecificationTarget(uuid4(), target.product, target.pbi),
            SpecificationTarget(target.workspace, other_product, target.pbi),
            SpecificationTarget(target.workspace, target.product, uuid4()),
        ):
            with pytest.raises(httpx.HTTPStatusError) as denied:
                await read_specification(viewer, other)
            assert denied.value.response.status_code == 404
        assert (await viewer.delete("/api/auth/session")).status_code == 204
        with pytest.raises(httpx.HTTPStatusError) as expired:
            await read_specification(viewer, target)
        assert expired.value.response.status_code == 401
        assert await read_specification(owner, target) == saved


@pytest.mark.integration
def test_specification_access() -> None:
    """A signed-in viewer can only read within the selected scope and current session."""

    async def verify() -> None:
        await _clear_identity()
        try:
            await _scenario()
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(verify())
