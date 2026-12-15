"""Operational entry points for the packaged application."""

import json
from typing import Annotated

import typer

app = typer.Typer(no_args_is_help=True, pretty_exceptions_enable=False, add_completion=False)
migrations = typer.Typer(no_args_is_help=True)
app.add_typer(migrations, name="migrations", help="Apply or inspect Alembic revisions.")


@app.command()
def serve(
    host: str = "127.0.0.1",
    port: Annotated[int, typer.Option(min=1, max=65535)] = 8000,
) -> None:
    """Run the ASGI application using Uvicorn."""
    import uvicorn
    from app.platform.observability.diagnostics import diagnostics

    with diagnostics():
        uvicorn.run(
            "app.main:app",
            host=host,
            port=port,
            log_config=None,
            access_log=False,
            log_level="info",
        )


@app.command()
def openapi() -> None:
    """Write the offline OpenAPI document to standard output."""
    from app.main import app as api

    typer.echo(json.dumps(api.openapi()))


@migrations.command()
def upgrade() -> None:
    """Apply pending migrations through the locked Alembic environment."""
    from alembic import command
    from app.migrations.runner import migration_config

    command.upgrade(migration_config(), "head")


@migrations.command()
def status() -> None:
    """Show the current revision and available heads."""
    from alembic import command
    from app.migrations.runner import migration_config

    config = migration_config()
    command.current(config, verbose=True)
    command.heads(config, verbose=True)


@app.command(
    context_settings={
        "allow_extra_args": True,
        "ignore_unknown_options": True,
        "help_option_names": [],
    }
)
def identity(ctx: typer.Context) -> None:
    """Run the Identity operator. Use identity --help to list commands."""
    from app.operator import main

    main(ctx.args)


@app.command()
def metrics() -> None:
    """Run the PostgreSQL metrics collector with its mounted secret."""
    from app.platform.observability.postgres_metrics import main

    main()
