"""Verify router imports and application assembly independently."""

import subprocess
import sys


def test_authentication_import_is_independent() -> None:
    """Import route declarations without loading unrelated capabilities or startup."""
    subprocess.run(
        [
            sys.executable,
            "-c",
            "import sys; import app.modules.identity.routers; "
            "assert not {'app.main', 'app.hooks', 'app.modules.products', 'app.modules.products.tree', 'app.modules.workspaces'} & sys.modules.keys()",
        ],
        check=True,
    )


def test_repeated_application_assembly() -> None:
    """Each app owns its handlers, telemetry registry and OpenAPI cache."""
    from app.main import app, create_app

    other = create_app()
    assert other.failures is not app.failures
    assert other.event_registry is not app.event_registry
    assert other.openapi() is not app.openapi()
    assert other.openapi() == app.openapi()


def test_workspace_parameter_order() -> None:
    """Keep injected workspace IDs first in generated client paths."""
    from app.main import app

    path = "/api/workspaces/{workspace_id}/members/{member_id}"
    parameters = app.openapi()["paths"][path]["patch"]["parameters"]
    assert [field["name"] for field in parameters] == ["workspace_id", "member_id", "expected_role"]


def test_all_capabilities_enforce_declared_failures() -> None:
    """Every capability operation must participate, including routes with no direct failures."""
    from app.main import create_app
    from app.platform.http.errors import ApplicationRoute
    from fastapi.routing import APIRoute, iter_route_contexts

    api = create_app()
    for context in iter_route_contexts(api.routes):
        route = context.original_route
        if not isinstance(route, APIRoute) or "Health" in route.tags:
            continue
        assert isinstance(route, ApplicationRoute), route.path
        assert route.failures is not None, route.path
        assert len(set(route.failures)) == len(route.failures)


def test_offline_export_requires_no_engine() -> None:
    """Detect accidental engine construction on import or schema export."""
    subprocess.run(
        [
            sys.executable,
            "-c",
            "from unittest.mock import patch\n"
            "with patch('sqlalchemy.ext.asyncio.create_async_engine', side_effect=AssertionError):\n"
            "    from app.main import app\n"
            "    assert app.openapi()['paths']",
        ],
        check=True,
    )


def test_documentation_routes() -> None:
    """Serve the offline contract and both documentation UIs without a database."""
    from app.main import create_app
    from fastapi.testclient import TestClient

    api = create_app()
    client = TestClient(api)
    assert client.get("/openapi.json").json() == api.openapi()
    for path in ("/docs", "/redoc"):
        response = client.get(path)
        assert response.status_code == 200
        assert "/openapi.json" in response.text


def test_minimal_application() -> None:
    """An application without capability routes still has an offline failure contract."""
    from app.platform.http.application import Application
    from app.platform.http.errors import ExceptionRegistry

    api = Application(failures=ExceptionRegistry())
    assert "ApiFailure" in api.openapi()["components"]["schemas"]


def test_previous_failure_components_remain_available() -> None:
    """Retain the existing generated TypeScript imports across canonical ordering."""
    from app.main import app

    models = app.openapi()["components"]["schemas"]
    for current, previous in app.schema_aliases:
        assert models[previous]["discriminator"] == models[current]["discriminator"]
