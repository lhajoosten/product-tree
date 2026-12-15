"""Exercise the startup runner with test-only revisions in an isolated schema."""

import asyncio
from pathlib import Path
from shutil import copyfile
from unittest.mock import patch

import pytest
from app.hooks import migration_lifespan
from app.migrations import runner
from app.platform.database import engine
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine


def _revision(directory: Path, name: str, parent: str | None, *statements: str) -> None:
    operations = "".join(f"    op.execute({sql!r})\n" for sql in statements)
    (directory / "versions" / f"{name}.py").write_text(
        f"from alembic import op\nrevision = {name!r}\ndown_revision = {parent!r}\n"
        f"def upgrade():\n{operations}"
    )


async def _start() -> None:
    async with migration_lifespan():
        pass


async def _check_upgrade(directory: Path, database: AsyncEngine) -> None:
    async with database.begin() as connection:
        await connection.execute(text("CREATE SCHEMA migration_probe"))

    _revision(directory, "initial", None, "CREATE TABLE items (id integer PRIMARY KEY)")
    await _start()
    async with database.begin() as connection:
        await connection.execute(text("INSERT INTO items VALUES (42)"))

    _revision(directory, "extended", "initial", "ALTER TABLE items ADD COLUMN label text")
    await asyncio.gather(_start(), _start())
    await _start()
    async with database.connect() as connection:
        assert (await connection.execute(text("SELECT id, label FROM items"))).all() == [(42, None)]
        assert (
            await connection.scalar(text("SELECT version_num FROM alembic_version")) == "extended"
        )

    _revision(
        directory,
        "broken",
        "extended",
        "ALTER TABLE items ADD COLUMN unwanted integer",
        "INSERT INTO items (id) VALUES (42)",
    )
    with pytest.raises(IntegrityError):
        await _start()

    async with database.connect() as connection:
        assert (
            await connection.scalar(text("SELECT version_num FROM alembic_version")) == "extended"
        )
        assert (await connection.execute(text("SELECT * FROM items"))).all() == [(42, None)]


@pytest.mark.integration
def test_startup_upgrades_and_rolls_back(tmp_path: Path) -> None:
    """Preserve existing data through concurrent starts, restarts and failed upgrades."""
    (tmp_path / "versions").mkdir()
    copyfile(runner.SCRIPT_LOCATION / "env.py", tmp_path / "env.py")

    async def run() -> None:
        database = create_async_engine(
            engine.url, connect_args={"options": "-csearch_path=migration_probe"}
        )
        try:
            with (
                patch.object(runner, "SCRIPT_LOCATION", tmp_path),
                patch.object(runner, "engine", database),
            ):
                await _check_upgrade(tmp_path, database)
        finally:
            await database.dispose()

    asyncio.run(run())
