"""Configuration for the backend application."""

from typing import Annotated, Literal, Self

from pydantic import (
    EmailStr,
    Field,
    HttpUrl,
    SecretStr,
    StringConstraints,
    ValidationInfo,
    field_validator,
    model_validator,
)
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError

type NonBlank = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
type Seconds = Annotated[float, Field(gt=0, allow_inf_nan=False)]


class Settings(BaseSettings):
    """Validate runtime inputs before constructing the engine or starting migrations."""

    app_name: NonBlank = "Product Tree API"
    app_version: NonBlank = "0.1.0"
    service_name: NonBlank = "product-tree-api"
    service_revision: NonBlank | None = None
    environment: Literal["development", "test", "staging", "production"] = "development"
    debug: bool = False
    enable_local_agents: bool = False
    telemetry_endpoint: HttpUrl | None = Field(default=None, repr=False)
    openlit_endpoint: HttpUrl | None = Field(default=None, repr=False)
    database_url: str = Field(
        default="postgresql+psycopg://product_tree:product_tree@127.0.0.1:5432/product_tree",
        repr=False,
    )

    database_pool_size: int = Field(default=5, gt=0)
    database_max_overflow: int = Field(default=10, ge=0)
    database_pool_timeout_seconds: Seconds = 30.0
    database_readiness_timeout_seconds: Seconds = 1.0

    enable_github_oauth: bool = False
    github_app_id: int | None = Field(default=None, gt=0, lt=2**63)
    github_client_id: NonBlank | None = Field(default=None, max_length=200)
    github_client_secret: SecretStr | None = Field(default=None, repr=False)
    github_credential_key_id: NonBlank | None = Field(default=None, max_length=64)
    github_credential_key: SecretStr | None = Field(default=None, repr=False)

    authenticator_key: SecretStr | None = Field(default=None, repr=False)
    password_blocklist: NonBlank | None = None
    auth_origin: NonBlank | None = None
    auth_rp_id: NonBlank | None = None
    email_backend: Literal["smtp", "console"] = "smtp"
    installation_secret: SecretStr | None = Field(
        default=None, min_length=32, max_length=256, repr=False
    )
    email_verification_key: SecretStr | None = Field(default=None, min_length=32, repr=False)
    smtp_host: NonBlank | None = None
    smtp_port: int = Field(default=587, ge=1, le=65535)
    smtp_username: NonBlank | None = Field(default=None, repr=False)
    smtp_password: SecretStr | None = None
    smtp_sender: EmailStr | None = None

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        hide_input_in_errors=True,
    )

    @property
    def local_agents(self) -> bool:
        """Only a local backend can send specification text to LM Studio."""
        return self.enable_local_agents and self.environment in ("development", "test")

    @field_validator("installation_secret", mode="before")
    @classmethod
    def installation_key(cls, value: object) -> object:
        """An unset key locks deployed setup. Reject padded or blank credentials."""
        if value == "":
            return None
        if isinstance(value, str) and value != value.strip():
            raise ValueError("INSTALLATION_SECRET cannot have surrounding whitespace")
        return value

    @field_validator("telemetry_endpoint", "openlit_endpoint")
    @classmethod
    def validate_collector(cls, url: HttpUrl | None, info: ValidationInfo) -> HttpUrl | None:
        """Accept only local receiver origins without credentials or paths."""
        service = "openlit" if info.field_name == "openlit_endpoint" else "grafana"
        if url is not None and (
            url.host not in {"127.0.0.1", "localhost", "[::1]", service}
            or url.username
            or url.password
            or url.query
            or url.fragment
            or url.path != "/"
        ):
            raise ValueError(f"{str(info.field_name).upper()} requires a local collector origin")
        return url

    @field_validator("database_url")
    @classmethod
    def validate_database_url(cls, value: str) -> str:
        """Use the same URL parser as the engine without exposing rejected input."""
        try:
            url = make_url(value)
        except ArgumentError, ValueError:
            raise ValueError("Invalid DATABASE_URL") from None
        if url.drivername != "postgresql+psycopg" or not (url.database or "").strip():
            raise ValueError("DATABASE_URL requires postgresql+psycopg and a database name")
        # Validate dialect options even during offline schema generation.
        try:
            dialect = url.get_dialect()
            dialect().create_connect_args(url)
        except ArgumentError, ValueError:
            raise ValueError("Invalid DATABASE_URL connection options") from None
        if url.port is not None and not 1 <= url.port <= 65535:
            raise ValueError("DATABASE_URL port must be between 1 and 65535")
        return value

    @model_validator(mode="after")
    def validate_deployment(self) -> Self:
        """Prevent local defaults from silently configuring a deployed service."""
        if self.email_backend == "console" and self.environment != "development":
            raise ValueError("EMAIL_BACKEND=console requires ENVIRONMENT=development")
        if self.openlit_endpoint and not self.telemetry_endpoint:
            raise ValueError("OPENLIT_ENDPOINT requires TELEMETRY_ENDPOINT")
        if self.environment in ("staging", "production"):
            if "database_url" not in self.model_fields_set:
                raise ValueError("DATABASE_URL is required in staging and production")
            if self.telemetry_endpoint:
                raise ValueError("TELEMETRY_ENDPOINT is for local development and tests only")
            if self.debug:
                raise ValueError("DEBUG must be disabled in staging and production")
        return self


settings = Settings()
