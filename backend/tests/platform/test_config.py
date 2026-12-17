"""Configuration precedence and safe failure at the application boundary."""

import os
import subprocess
import sys
from pathlib import Path

import pytest
from app.platform.config import Settings
from pydantic import ValidationError

DATABASE = "postgresql+psycopg://user:private-marker@db.example/app"


@pytest.fixture(autouse=True)
def isolated_settings(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Exercise real dotenv loading without inheriting developer configuration."""
    monkeypatch.chdir(tmp_path)
    for name in os.environ.copy():
        if name.lower() in Settings.model_fields:
            monkeypatch.delenv(name)


@pytest.mark.parametrize("mode", ["development", "test"])
def test_local_defaults(mode: str, monkeypatch: pytest.MonkeyPatch) -> None:
    """Local modes can load without credentials or a running server."""
    if mode == "test":
        monkeypatch.setenv("ENVIRONMENT", mode)
    settings = Settings()
    assert settings.environment == mode
    assert settings.email_backend == "smtp"
    assert settings.debug is False
    assert settings.service_name == "product-tree-api"
    assert settings.service_revision is None
    assert settings.database_pool_size == 5
    assert settings.database_max_overflow == 10
    assert settings.database_pool_timeout_seconds == 30
    assert settings.database_readiness_timeout_seconds == 1
    assert settings.database_url.endswith("@127.0.0.1:5432/product_tree")


def test_environment_overrides_dotenv(monkeypatch: pytest.MonkeyPatch) -> None:
    """Process values take precedence over a local file, which overrides defaults."""
    Path(".env").write_text(f"ENVIRONMENT=staging\nDATABASE_URL={DATABASE}\nDEBUG=true\n")
    monkeypatch.setenv("DEBUG", "false")
    settings = Settings()
    assert settings.environment == "staging"
    assert settings.database_url == DATABASE
    assert not settings.debug
    assert "private-marker" not in repr(settings)


@pytest.mark.parametrize("mode", ["staging", "production"])
def test_deployed_settings(mode: str, monkeypatch: pytest.MonkeyPatch) -> None:
    """Require an explicit database and reject debugging on deployed services."""
    monkeypatch.setenv("ENVIRONMENT", mode)
    with pytest.raises(ValidationError, match="DATABASE_URL"):
        Settings()
    monkeypatch.setenv("DATABASE_URL", DATABASE)
    assert Settings().database_url == DATABASE
    monkeypatch.setenv("DEBUG", "true")
    with pytest.raises(ValidationError, match="DEBUG") as error:
        Settings()
    assert "private-marker" not in str(error.value)


@pytest.mark.parametrize(
    "value",
    [
        "",
        "sqlite:///local.db",
        "postgresql://db/app",
        "postgresql+psycopg://db:65536/app",
        "postgresql+psycopg://db/",
    ],
)
def test_incompatible_database_url(value: str, monkeypatch: pytest.MonkeyPatch) -> None:
    """Reject unusable connection strings before engine initialization."""
    monkeypatch.setenv("DATABASE_URL", value)
    with pytest.raises(ValidationError, match="DATABASE_URL"):
        Settings()


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("ENVIRONMENT", "private-marker"),
        ("DEBUG", "private-marker"),
        ("AUTH_ORIGIN", "https://example.org/private-marker"),
        ("AUTH_ORIGIN", "https://localhost:private-marker"),
        ("AUTH_RP_ID", "private-marker"),
        ("DATABASE_URL", "postgresql+psycopg://db:private-marker/app"),
        ("DATABASE_URL", "postgresql+psycopg://db/app?port=private-marker"),
    ],
)
def test_invalid_startup_does_not_disclose_input(name: str, value: str) -> None:
    """Inspect the full import traceback, including chained parsing errors."""
    result = subprocess.run(
        [sys.executable, "-c", "import app.main"],
        env={**os.environ, name: value},
        text=True,
        capture_output=True,
        check=False,
    )
    assert result.returncode != 0
    assert name.lower() in result.stderr.lower()
    assert "private-marker" not in result.stderr


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("SERVICE_NAME", " "),
        ("SERVICE_REVISION", ""),
        ("DATABASE_POOL_SIZE", "0"),
        ("DATABASE_MAX_OVERFLOW", "-1"),
        ("DATABASE_POOL_TIMEOUT_SECONDS", "nan"),
        ("DATABASE_POOL_TIMEOUT_SECONDS", "0"),
        ("DATABASE_READINESS_TIMEOUT_SECONDS", "inf"),
        ("DATABASE_READINESS_TIMEOUT_SECONDS", "-1"),
    ],
)
def test_invalid_runtime_options(name: str, value: str, monkeypatch: pytest.MonkeyPatch) -> None:
    """Reject blank metadata, unbounded capacity and unusable time limits."""
    monkeypatch.setenv(name, value)
    with pytest.raises(ValidationError, match=name.lower()):
        Settings()


def test_runtime_overrides(monkeypatch: pytest.MonkeyPatch) -> None:
    """Keep deployment identity independent of the public API name and version."""
    monkeypatch.setenv("SERVICE_NAME", "tree-backend")
    monkeypatch.setenv("SERVICE_REVISION", "abc123")
    monkeypatch.setenv("DATABASE_READINESS_TIMEOUT_SECONDS", "0.5")
    settings = Settings()
    assert settings.service_name == "tree-backend"
    assert settings.service_revision == "abc123"
    assert settings.app_name == "Product Tree API"
    assert settings.database_readiness_timeout_seconds == 0.5


@pytest.mark.parametrize(
    "endpoint",
    [
        "http://example.org:4318",
        "http://private-marker@localhost:4318",
        "http://localhost:4318/v1/logs",
        "http://127.0.0.1:4318?token=private-marker",
    ],
)
def test_collector_requires_local_origin(endpoint: str, monkeypatch: pytest.MonkeyPatch) -> None:
    """Only enable an explicit local receiver without credentials."""
    monkeypatch.setenv("TELEMETRY_ENDPOINT", endpoint)
    with pytest.raises(ValidationError, match="TELEMETRY_ENDPOINT") as error:
        Settings()
    assert "private-marker" not in str(error.value)


def test_deployment_rejects_local_telemetry(monkeypatch: pytest.MonkeyPatch) -> None:
    """Require a separate decision for deployed telemetry."""
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("DATABASE_URL", DATABASE)
    monkeypatch.setenv("TELEMETRY_ENDPOINT", "http://grafana:4318")
    with pytest.raises(ValidationError, match="TELEMETRY_ENDPOINT"):
        Settings()


@pytest.mark.parametrize("mode", ["test", "staging", "production"])
def test_console_mail_requires_development(mode: str, monkeypatch: pytest.MonkeyPatch) -> None:
    """Never expose mail contents through a deployed or automated process."""
    monkeypatch.setenv("ENVIRONMENT", mode)
    monkeypatch.setenv("DATABASE_URL", DATABASE)
    monkeypatch.setenv("EMAIL_BACKEND", "console")
    with pytest.raises(ValidationError, match="EMAIL_BACKEND"):
        Settings()


def test_email_key_is_private(monkeypatch: pytest.MonkeyPatch) -> None:
    """A short or exposed verification secret would weaken low-entropy proofs."""
    monkeypatch.setenv("EMAIL_VERIFICATION_KEY", "short")
    with pytest.raises(ValidationError):
        Settings()
    secret = "test-marker-" * 4
    monkeypatch.setenv("EMAIL_VERIFICATION_KEY", secret)
    config = Settings()
    assert config.email_verification_key is not None
    assert secret not in repr(config)
    assert secret not in config.model_dump_json()


def test_installation_secret(monkeypatch: pytest.MonkeyPatch) -> None:
    """Only explicit high-entropy inputs should be used and never displayed."""
    for invalid in ("too-short", " " * 32):
        monkeypatch.setenv("INSTALLATION_SECRET", invalid)
        with pytest.raises(ValidationError):
            Settings()
    key = "private-installation-marker-" * 2
    monkeypatch.setenv("INSTALLATION_SECRET", key)
    settings = Settings()
    assert settings.installation_secret is not None
    assert settings.installation_secret.get_secret_value() == key
    assert key not in repr(settings)
