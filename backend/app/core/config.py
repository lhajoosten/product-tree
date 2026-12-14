"""Configuration for the backend application."""

from typing import Annotated, Literal, Self

from app.identity.config import BrowserIdentity, browser_identity
from pydantic import Field, HttpUrl, StringConstraints, field_validator, model_validator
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
    telemetry_endpoint: HttpUrl | None = Field(default=None, repr=False)
    database_url: str = Field(
        default="postgresql+psycopg://product_tree:product_tree@127.0.0.1:5432/product_tree",
        repr=False,
    )

    database_pool_size: int = Field(default=5, gt=0)
    database_max_overflow: int = Field(default=10, ge=0)
    database_pool_timeout_seconds: Seconds = 30.0
    database_readiness_timeout_seconds: Seconds = 1.0

    auth_origin: NonBlank | None = None
    auth_rp_id: NonBlank | None = None

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        hide_input_in_errors=True,
    )

    @field_validator("telemetry_endpoint")
    @classmethod
    def validate_collector(cls, url: HttpUrl | None) -> HttpUrl | None:
        """Accept only local receiver origins without credentials or paths."""
        if url is not None and (
            url.host not in {"127.0.0.1", "localhost", "[::1]", "grafana"}
            or url.username
            or url.password
            or url.query
            or url.fragment
            or url.path != "/"
        ):
            raise ValueError("TELEMETRY_ENDPOINT requires a local collector origin")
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
        if url.port is not None and not 1 <= url.port <= 65535:
            raise ValueError("DATABASE_URL port must be between 1 and 65535")
        return value

    @model_validator(mode="after")
    def validate_deployment(self) -> Self:
        """Prevent local defaults from silently configuring a deployed service."""
        if self.environment in ("staging", "production"):
            if "database_url" not in self.model_fields_set:
                raise ValueError("DATABASE_URL is required in staging and production")
            if self.telemetry_endpoint:
                raise ValueError("TELEMETRY_ENDPOINT is for local development and tests only")
            if self.debug:
                raise ValueError("DEBUG must be disabled in staging and production")
        # Deployments can stage migrations before configuring public authentication.
        if self.auth_origin is not None or self.auth_rp_id is not None:
            _ = self.browser_identity
        return self

    @property
    def browser_identity(self) -> BrowserIdentity | None:
        """Return the browser configuration, leaving unconfigured deployments closed."""
        deployed = self.environment in ("staging", "production")
        if deployed and self.auth_origin is None:
            if self.auth_rp_id is not None:
                raise ValueError("AUTH_ORIGIN is required with AUTH_RP_ID")
            return None
        return browser_identity(
            self.auth_origin or "http://localhost:5173", self.auth_rp_id, deployed=deployed
        )


settings = Settings()
