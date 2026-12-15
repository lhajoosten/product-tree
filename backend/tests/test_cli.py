"""Exercise the actual Python module entry point."""

import json
import os
import subprocess
import sys

import pytest
from app.main import app


def invoke(*args: str) -> subprocess.CompletedProcess[str]:
    """Run without a reachable database."""
    return subprocess.run(
        [sys.executable, "-m", "app", *args],
        env={
            **os.environ,
            "DATABASE_URL": "postgresql+psycopg://localhost:1/unreachable",
            "NO_COLOR": "1",
        },
        text=True,
        capture_output=True,
        check=False,
        timeout=15,
    )


def test_help_and_export() -> None:
    """Discover the commands and export only JSON on stdout."""
    help_result = invoke("--help")
    assert help_result.returncode == 0
    for name in ("serve", "identity", "metrics", "openapi", "migrations"):
        assert name in help_result.stdout
    identity = invoke("identity", "--help")
    assert identity.returncode == 0
    assert "python -m app identity" in identity.stdout
    assert "bootstrap" in identity.stdout
    schema = invoke("openapi")
    assert schema.returncode == 0, schema.stderr
    assert json.loads(schema.stdout) == app.openapi()


@pytest.mark.parametrize(
    "args",
    [("identity", "restore", "invalid"), ("serve", "--port", "0"), ("migrations", "unknown")],
)
def test_bad_arguments(args: tuple[str, ...]) -> None:
    """Delegate invalid input to the owning parser."""
    result = invoke(*args)
    assert result.returncode == 2
    assert "usage" in result.stderr.lower()
