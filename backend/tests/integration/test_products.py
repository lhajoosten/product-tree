"""Product permissions, workspace scoping and persistent card settings."""

import asyncio
from collections.abc import Awaitable, Callable
from unittest.mock import patch
from uuid import UUID

import httpx
import pytest
from app.platform.config import settings

from .browser import (
    ORIGIN,
    Authenticator,
    _bootstrap,
    _clear_identity,
    _client,
    _enroll,
    _sign_in,
)
from .database import engine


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
    assert (await owner.get(f"{other_products}/{product['id']}")).status_code == 404
    results = await asyncio.gather(
        owner.post(other_products, json={"name": product["name"]}),
        owner.post(other_products, json={"name": " NORTHSTAR LABS "}),
    )
    assert sorted(result.status_code for result in results) == [201, 409]
    assert (
        next(result for result in results if result.status_code == 409).json()["code"]
        == "product_name_taken"
    )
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
    directory = (await viewer.get(products)).json()
    assert {row["name"]: row["icon"] for row in directory} == {"Plain": "chef", "Original": "box"}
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
    async with _client() as reloaded:
        reloaded.cookies.update(viewer.cookies)
        saved = (await reloaded.get(plain)).json()
        assert saved["icon"] == "chef"
        assert saved["background"] == "blank"


@pytest.mark.integration
@pytest.mark.parametrize("flow", [_product_flow, _background_flow])
def test_products(flow: Callable[[httpx.AsyncClient, httpx.AsyncClient], Awaitable[None]]) -> None:
    """Exercise product behavior through authenticated requests."""

    async def verify() -> None:
        await _clear_identity()
        try:
            async with _client() as first, _client() as second:
                await flow(first, second)
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(verify())
