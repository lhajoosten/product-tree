"""Configuration for the backend application."""

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Settings for the backend application.

    Attributes:
        app_name (str): The name of the application.
        app_version (str): The version of the application.
        environment (str): The environment the application is running in.
        debug (bool): Whether debug mode is enabled.
        database_url (str): SQLAlchemy URL for the PostgreSQL database.

    """

    app_name: str = "Product Tree API"
    app_version: str = "0.1.0"
    environment: str = "development"
    debug: bool = False
    database_url: str = "postgresql+psycopg://product_tree:product_tree@127.0.0.1:5432/product_tree"

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
