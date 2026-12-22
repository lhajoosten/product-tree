"""Exercise the actual Import Linter configuration against isolated capabilities."""

import shutil
import subprocess
import sysconfig
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[2]


@pytest.mark.parametrize(
    ("source", "target", "failure"),
    [
        ("app.main", "agents.routers", None),
        ("app.main", "agents.local", "private import"),
        ("agents.routers", "authn.dependencies", None),
        ("agents.routers", "authn.repositories", "private import"),
        ("agents.routers", "products.tree.dependencies", None),
        ("agents.routers", "products.tree.repositories", "private import"),
        ("app.main", "accounts.routers", None),
        ("app.main", "accounts.schemas", "private import"),
        ("accounts.routers", "authn.dependencies", None),
        ("accounts.routers", "authn.repositories", "private import"),
        ("accounts.services", "identity.directory", "private import"),
        ("identity.directory", "accounts.public", "reverse dependency"),
        ("accounts.schemas", "authn.schemas", None),
        ("accounts.schemas", "authn.dependencies", "private import"),
        ("accounts.routers", "identity.public", None),
        ("accounts.services", "authn.public", None),
        ("accounts.services", "authn.proofs.email_verification", "private import"),
        ("authn.services", "accounts.public", "reverse dependency"),
        ("products.access", "authn.public", "reverse dependency"),
        ("products.tree.github_consent", "authn.public", "reverse dependency"),
        ("products.tree.github_consent", "workspaces.public", None),
        ("workspaces.public", "authn.public", None),
        ("products.tree.execution", "identity.public", "reverse dependency"),
        ("workspaces.access", "authz.public", None),
        ("authz.public", "identity.public", "reverse dependency"),
        ("authz.public", "workspaces.public", "reverse dependency"),
        ("accounts.routers", "workspaces.public", "reverse dependency"),
        ("orders.services", "catalog.public", None),
        ("products.repositories", "orders.public", "reverse dependency"),
        ("orders.services", "catalog.reporting", "private import"),
        ("products.tree.services", "products.future", "private import"),
        ("products.future", "products.tree.services", "private import"),
        ("app.postgres_metrics", "catalog.public", "reverse dependency"),
        ("app.migrations.runner", "products.entities", "private import"),
        ("app.migrations.metadata", "identity.entities", None),
        ("app.migrations.metadata", "authn.entities", None),
        ("identity.directory", "authn.public", "reverse dependency"),
        ("authn.services", "identity.public", None),
        (
            "authn.services",
            "authn.proofs.registration",
            "Browser sign-in stays independent of enrollment and recovery BROKEN",
        ),
        ("workspaces.repositories", "authn.proofs.grants", "private import"),
        (
            "authn.methods.webauthn",
            "authn.proofs.registration",
            "Credential verification is independent of grants and recovery BROKEN",
        ),
        (
            "authn.methods.password_login",
            "authn.proofs.password_reset",
            "Credential verification is independent of grants and recovery BROKEN",
        ),
        ("accounts.routers", "authn.methods.passkeys", "private import"),
        ("workspaces.access", "authn.public", None),
        ("authn.services", "identity.entities", "private import"),
        ("app.migrations.env", "products.entities", "private import"),
        ("app.extra", "app.migrations.metadata", "Only Alembic loads migration metadata BROKEN"),
        ("app.operator", "products.entities", "private import"),
        ("products.services", "workspaces.dependencies", "private import"),
        (
            "orders.services",
            "orders.dependencies",
            "Business logic and persistence stay independent of HTTP BROKEN",
        ),
        (
            "orders.public",
            "fastapi",
            "Business logic and persistence stay independent of HTTP BROKEN",
        ),
        (
            "app.platform.database",
            "app.postgres_metrics",
            "Infrastructure stays below capabilities BROKEN",
        ),
        (
            "orders.services",
            "app.migrations.runner",
            "Capabilities stay independent of application adapters BROKEN",
        ),
        ("app.extra", "app.hooks", "Only the application loads the lifespan BROKEN"),
        (
            "app.extra",
            "app.operator",
            "Only the CLI loads the ASGI and operator entry points BROKEN",
        ),
        ("app.extra", "app.cli", "Only the module entry point loads the CLI BROKEN"),
        ("app.cli", "app.main", None),
        ("app.cli", "app.operator", None),
        ("app.cli", "authn.operator", "private import"),
        ("app.extra", "app.migrations.env", "Entry points are never imported BROKEN"),
        ("app.main", "authn.routers", None),
        ("app.main", "app.platform.http.application", None),
        (
            "orders.routers",
            "app.platform.http.application",
            "Only composition builds the HTTP application BROKEN",
        ),
        (
            "app.platform.http.application",
            "app.hooks",
            "Infrastructure stays below capabilities BROKEN",
        ),
        ("app.main", "authn.http_errors", "private import"),
        ("app.main", "authn.config", None),
        ("orders.services", "authn.config", "private import"),
        ("workspaces.repositories", "authn.repositories", "private import"),
        ("authn.repositories", "workspaces.public", "reverse dependency"),
        ("products.dependencies", "workspaces.repositories", "private import"),
        ("workspaces.repositories", "authn.dependencies", "private import"),
        ("app.main", "identity.entities", "private import"),
        ("app.modules.workspaces.access", "identity.public", None),
        ("app.modules.workspaces.dependencies", "authn.dependencies", None),
        ("app.modules.workspaces.schemas", "authn.schemas", None),
        ("app.main", "workspaces.routers", None),
        ("app.main", "workspaces.events", None),
        ("app.main", "workspaces.enrollment", None),
        ("app.migrations.metadata", "workspaces.entities", None),
        ("app.operator", "workspaces.entities", None),
        ("app.modules.products.dependencies", "workspaces.dependencies", None),
        ("app.modules.products.routers", "workspaces.dependencies", "private import"),
        (
            "app.platform.persistence",
            "fastapi",
            "Business logic and persistence stay independent of HTTP BROKEN",
        ),
        ("products.routers", "authn.dependencies", None),
        ("products.http_errors", "authn.http_errors", "private import"),
        ("products.tree.http_errors", "authn.http_errors", "private import"),
        ("app.main", "products.routers", None),
        ("app.main", "products.http_errors", "private import"),
        ("app.migrations.metadata", "products.entities", None),
        ("app.main", "products.tree.routers", None),
        ("app.main", "products.tree.http_errors", "private import"),
        ("app.migrations.metadata", "products.tree.entities", None),
        ("orders.services", "products.tree.routers", "private import"),
        ("orders.services", "products.tree.http_errors", "private import"),
        ("orders.services", "products.tree.entities", "private import"),
        ("orders.services", "products.entities", "private import"),
        ("orders.services", "products.repositories", "private import"),
        ("orders.services", "products.routers", "private import"),
        ("orders.services", "products.http_errors", "private import"),
        ("products.schemas", "authn.schemas", "private import"),
        (
            "products.repositories",
            "products.tree.entities",
            "private import",
        ),
        ("products.tree.services", "products.public", None),
        (
            "products.tree.services",
            "products.entities",
            "private import",
        ),
        (
            "products.tree.services",
            "products.tree.schemas",
            "Business logic and persistence stay independent of HTTP BROKEN",
        ),
        ("products.tree.dependencies", "workspaces.dependencies", None),
        ("products.tree.routers", "workspaces.dependencies", "private import"),
        ("products.tree.routers", "authn.dependencies", None),
        ("orders.services", "workspaces.dependencies", "private import"),
        ("orders.services", "workspaces.routers", "private import"),
        ("orders.services", "workspaces.enrollment", "private import"),
        ("orders.services", "workspaces.events", "private import"),
        ("products.repositories", "workspaces.entities", "private import"),
        ("workspaces.services", "identity.entities", "private import"),
        (
            "workspaces.services",
            "app.modules.products.public",
            "reverse dependency",
        ),
        ("app.migrations.env", "authn.config", None),
        ("app.operator", "authn.operator", None),
        ("app.modules.workspaces.routers", "authn.dependencies", None),
        ("app.modules.workspaces.routers", "authn.schemas", None),
        ("app.modules.workspaces.routers", "authn.http_errors", "private import"),
        ("orders.services", "identity.entities", "private import"),
        ("orders.services", "authn.dependencies", "private import"),
        ("orders.services", "authn.routers", "private import"),
        ("orders.services", "authn.schemas", "private import"),
        ("orders.services", "authn.operator", "private import"),
        ("orders.services", "authn.http_errors", "private import"),
        ("authn.services", "app.modules.workspaces.access", "private import"),
        ("authn.services", "orders.public", "reverse dependency"),
        ("workspaces.services", "orders.public", "reverse dependency"),
        ("orders.repositories", "workspaces.public", None),
        (
            "app.modules.workspaces.routers",
            "app.main",
            "Capabilities stay independent of application adapters BROKEN",
        ),
        (
            "app.modules.products.routers",
            "app.hooks",
            "Capabilities stay independent of application adapters BROKEN",
        ),
        ("orders.services", "orders.repositories", None),
        ("orders.services", "catalog.entities", "private import"),
        ("orders.services", "catalog", "private import"),
        (
            "app.platform.database",
            "catalog.public",
            "Infrastructure stays below capabilities BROKEN",
        ),
        (
            "app.platform.http.errors",
            "app.modules.authn.config",
            "Infrastructure stays below capabilities BROKEN",
        ),
        (
            "app.platform.database",
            "app.main",
            "Infrastructure stays below capabilities BROKEN",
        ),
        ("orders.services", "catalog.tree.helpers", "private import"),
        ("catalog.public", "orders.public", "cycle between capabilities"),
        (
            "orders.tree.services",
            "fastapi",
            "Business logic and persistence stay independent of HTTP BROKEN",
        ),
        (
            "orders.repositories",
            "orders.schemas",
            "Business logic and persistence stay independent of HTTP BROKEN",
        ),
        (
            "orders.repositories",
            "orders.services",
            "Persistence repositories cannot call services BROKEN",
        ),
        (
            "orders.routers",
            "orders.entities",
            "HTTP routers do not import entities directly BROKEN",
        ),
    ],
)
def test_capability_imports(tmp_path: Path, source: str, target: str, failure: str | None) -> None:
    """A newly added capability must be covered without registering its name."""
    shutil.copytree(BACKEND / "app", tmp_path / "app", ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copy(BACKEND / "architecture.py", tmp_path)
    modules = tmp_path / "app/modules"
    for package in ("", "orders", "catalog", "orders/tree", "catalog/tree"):
        directory = modules / package
        directory.mkdir(exist_ok=True)
        (directory / "__init__.py").touch()
    for module in (
        "orders.public",
        "accounts.public",
        "catalog.public",
        "catalog.entities",
        "catalog.reporting",
        "products.future",
        "products.http_errors",
        "products.tree.http_errors",
        "authn.http_errors",
        "orders.dependencies",
        "catalog.tree.helpers",
        "orders.repositories",
        "orders.schemas",
        "orders.entities",
        "orders.services",
    ):
        (modules / (module.replace(".", "/") + ".py")).touch()
    (modules / "orders/public.py").write_text("import app.modules.catalog.public\n")
    imported = (
        target if target == "fastapi" or target.startswith("app.") else f"app.modules.{target}"
    )
    importer = source if source.startswith("app.") else f"app.modules.{source}"
    with (tmp_path / (importer.replace(".", "/") + ".py")).open("a") as file:
        file.write(f"import {imported}\n")

    result = subprocess.run(
        [
            Path(sysconfig.get_path("scripts")) / "lint-imports",
            "--no-cache",
            "--no-logo",
            BACKEND / "importlinter.toml",
        ],
        cwd=tmp_path,
        text=True,
        capture_output=True,
        check=False,
    )
    report = result.stdout + result.stderr
    if failure is None:
        assert result.returncode == 0, report
    else:
        assert result.returncode == 1, report
        assert failure in report, report
        assert "BROKEN" in report, report
