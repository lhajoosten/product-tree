"""Product management failure contracts."""

import pytest
from app.main import create_app
from app.modules.authz.public import PermissionDenied
from app.modules.identity.public import IdentityConflict
from app.modules.products.exceptions import ProductNameTaken
from app.modules.products.routers import product_router
from app.modules.workspaces.public import WorkspaceResourceNotFound
from app.platform.config import settings
from app.platform.exceptions import declared_failures
from app.platform.http.database import get_session
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

PATH = "/api/workspaces/{workspace_id}/products"


def test_product_contracts() -> None:
    """Distinguish provider failures, create-only conflicts and validation."""
    schema = create_app().openapi()
    collection = schema["paths"][PATH]
    read = collection["get"]["responses"]
    detail = schema["paths"][PATH + "/{product_id}"]["get"]["responses"]
    write = collection["post"]["responses"]
    common = {"401", "404", "409", "422", "500", "503"}
    assert read.keys() == detail.keys() == common | {"200"}
    assert write.keys() == common | {"201", "403"}
    for status in common:
        assert read[status] == detail[status]
    assert read["409"]["content"]["application/json"]["schema"]["$ref"].endswith(
        "/IntegrityProblem"
    )
    models = schema["components"]["schemas"]
    for status, codes in (
        ("403", {"permission_denied", "request_origin_rejected"}),
        ("409", {"data_integrity", "product_name_taken"}),
    ):
        ref = write[status]["content"]["application/json"]["schema"]["$ref"]
        assert models[ref.split("/")[-1]]["discriminator"]["mapping"].keys() == codes
    assert models["ProductNameTakenProblem"]["properties"]["code"]["const"] == "product_name_taken"


@pytest.mark.parametrize("environment", ["development", "test", "staging", "production"])
def test_undeclared_failure(environment: str, monkeypatch: pytest.MonkeyPatch) -> None:
    """A read must never advertise a duplicate-name conflict."""
    monkeypatch.setattr(settings, "environment", environment)
    api = create_app()

    async def fail() -> None:
        raise ProductNameTaken()

    api.dependency_overrides[get_session] = fail
    client = TestClient(api)
    url = PATH.format(workspace_id="00000000-0000-0000-0000-000000000001")
    if environment in {"staging", "production"}:
        response = client.get(url)
        assert response.status_code == 409
        assert response.json()["code"] == "product_name_taken"
        assert response.json()["detail"] == ProductNameTaken.message
        assert response.headers["cache-control"] == "no-store"
    else:
        with pytest.raises(RuntimeError, match="ProductNameTaken"):
            client.get(url)


def test_role_endpoint_failures() -> None:
    """Keep local failures explicit even when workspace providers declare the same codes."""
    endpoints = {
        route.name: set(declared_failures(route.endpoint))
        for route in product_router().routes
        if isinstance(route, APIRoute)
    }
    missing = {WorkspaceResourceNotFound}
    restricted = missing | {PermissionDenied}
    assert endpoints["my_roles"] == missing
    assert endpoints["list_grants"] == restricted
    assert endpoints["grant_role"] == restricted | {IdentityConflict}
    assert endpoints["revoke_role"] == restricted
