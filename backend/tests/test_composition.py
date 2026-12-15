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
            "assert not {'app.main', 'app.hooks', 'app.products', 'app.tree', 'app.workspaces'} & sys.modules.keys()",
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
