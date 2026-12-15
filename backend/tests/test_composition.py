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
