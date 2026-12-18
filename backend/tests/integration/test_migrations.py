"""Exercise the startup runner with test-only revisions in an isolated schema."""

import asyncio
from pathlib import Path
from shutil import copyfile
from unittest.mock import patch

import pytest
from alembic import command
from app.hooks import migration_lifespan
from app.migrations import runner
from sqlalchemy import Connection, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from .database import engine


def _revision(directory: Path, name: str, parent: str | None, *statements: str) -> None:
    operations = "".join(f"    op.execute({sql!r})\n" for sql in statements)
    (directory / "versions" / f"{name}.py").write_text(
        f"from alembic import op\nrevision = {name!r}\ndown_revision = {parent!r}\n"
        f"def upgrade():\n{operations}"
    )


async def _start(database: AsyncEngine) -> None:
    async with migration_lifespan(database):
        pass


async def _check_upgrade(directory: Path, database: AsyncEngine) -> None:
    async with database.begin() as connection:
        await connection.execute(text("CREATE SCHEMA migration_probe"))

    _revision(directory, "initial", None, "CREATE TABLE items (id integer PRIMARY KEY)")
    await _start(database)
    async with database.begin() as connection:
        await connection.execute(text("INSERT INTO items VALUES (42)"))

    _revision(directory, "extended", "initial", "ALTER TABLE items ADD COLUMN label text")
    await asyncio.gather(_start(database), _start(database))
    await _start(database)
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
        await _start(database)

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
            with patch.object(runner, "SCRIPT_LOCATION", tmp_path):
                await _check_upgrade(tmp_path, database)
        finally:
            await database.dispose()

    asyncio.run(run())


@pytest.mark.integration
def test_profile_migration_preserves_unverified_accounts() -> None:
    """Existing accounts retain their credentials without inferring email or usage dates."""

    def upgrade(connection: Connection) -> None:
        connection.execute(text("CREATE SCHEMA profile_probe"))
        connection.execute(text("SET LOCAL search_path TO profile_probe"))
        config = runner.migration_config()
        config.attributes["connection"] = connection
        command.upgrade(config, "0011_execution")
        connection.execute(
            text("INSERT INTO accounts (id, name) VALUES (gen_random_uuid(), 'Owner')")
        )
        connection.execute(
            text(
                "INSERT INTO recovery_notices (id, account_id, recipient, created_at) "
                "SELECT gen_random_uuid(), id, 'old@example.org', now() FROM accounts"
            )
        )
        command.upgrade(config, "0013_email_attempts")
        connection.execute(
            text(
                "INSERT INTO passkeys (id, account_id, public_key, sign_count) "
                "SELECT 'credential', id, 'key', 7 FROM accounts"
            )
        )
        command.upgrade(config, "0014_passkeys")
        connection.execute(
            text(
                "INSERT INTO browser_sessions "
                "(digest, account_id, created_at, last_seen_at, verified_at) "
                "SELECT 'existing', id, now(), now(), now() FROM accounts"
            )
        )
        command.upgrade(config, "0015_sessions")
        assert (
            connection.scalar(
                text(
                    "SELECT device FROM browser_sessions "
                    "WHERE digest = 'existing' AND management_id IS NOT NULL"
                )
            )
            == "Browser"
        )
        assert (
            connection.scalar(
                text(
                    "SELECT count(*) FROM passkeys WHERE management_id IS NOT NULL AND "
                    "label = 'Passkey' AND created_at IS NULL AND last_used_at IS NULL "
                    "AND id = 'credential' AND public_key = 'key' AND sign_count = 7"
                )
            )
            == 1
        )
        assert connection.scalar(text("SELECT name FROM accounts")) == "Owner"
        assert connection.scalar(text("SELECT count(*) FROM verified_emails")) == 0
        assert connection.scalar(text("SELECT count(*) FROM pending_emails")) == 0
        assert (
            connection.scalar(text("SELECT recipient FROM recovery_notices")) == "old@example.org"
        )

    async def run() -> None:
        try:
            async with engine.connect() as connection:
                # The connection rolls the entire isolated schema back on exit.
                await connection.run_sync(upgrade)
        finally:
            await engine.dispose()

    asyncio.run(run())


@pytest.mark.integration
def test_descriptions_migrate_existing_branches() -> None:
    """Title-only records survive both directions with no fictional descriptions."""

    def upgrade(connection: Connection) -> None:
        connection.execute(text("CREATE SCHEMA description_probe"))
        connection.execute(text("SET LOCAL search_path TO description_probe"))
        config = runner.migration_config()
        config.attributes["connection"] = connection
        command.upgrade(config, "0027_product_undo")
        connection.execute(
            text("INSERT INTO workspaces(id,name) VALUES(gen_random_uuid(),'Studio')")
        )
        connection.execute(
            text(
                "INSERT INTO products(id,name,workspace_id) SELECT gen_random_uuid(),'Meals',id FROM workspaces"
            )
        )
        connection.execute(
            text(
                "INSERT INTO epics(id,name,product_id) SELECT gen_random_uuid(),'Ordering',id FROM products"
            )
        )
        connection.execute(
            text(
                "INSERT INTO features(id,name,product_id,epic_id) SELECT gen_random_uuid(),'Checkout',product_id,id FROM epics"
            )
        )
        command.upgrade(config, "0028_descriptions")
        assert connection.execute(
            text(
                "SELECT p.name,e.name,f.name,p.purpose,e.problem,f.capability FROM products p JOIN epics e ON p.id=e.product_id JOIN features f ON e.id=f.epic_id"
            )
        ).one() == ("Meals", "Ordering", "Checkout", None, None, None)
        command.downgrade(config, "0027_product_undo")
        assert connection.scalar(text("SELECT name FROM features")) == "Checkout"

    async def run() -> None:
        try:
            async with engine.connect() as connection:
                await connection.run_sync(upgrade)
        finally:
            await engine.dispose()

    asyncio.run(run())


@pytest.mark.integration
def test_pre_v3_plan_survives_upgrade() -> None:
    """Old bookmarks and assignments remain valid without inventing delivery history."""

    def upgrade(connection: Connection) -> None:
        connection.execute(text("CREATE SCHEMA v3_probe"))
        connection.execute(text("SET LOCAL search_path TO v3_probe"))
        config = runner.migration_config()
        config.attributes["connection"] = connection
        command.upgrade(config, "0023_owner_bootstrap")
        for statement in (
            "INSERT INTO workspaces(id,name) VALUES(gen_random_uuid(),'Studio')",
            "INSERT INTO products(id,name,workspace_id) SELECT gen_random_uuid(),'Meal Picker',id FROM workspaces",
            "INSERT INTO epics(id,name,product_id) SELECT gen_random_uuid(),'Ordering',id FROM products",
            "INSERT INTO features(id,name,product_id,epic_id) SELECT gen_random_uuid(),'Checkout',product_id,id FROM epics",
            "INSERT INTO releases(id,name,product_id) SELECT gen_random_uuid(),'MVP',id FROM products",
            "INSERT INTO release_features(product_id,release_id,feature_id) SELECT r.product_id,r.id,f.id FROM releases r JOIN features f USING(product_id)",
            "INSERT INTO pbis(id,name,product_id,priority,feature_id,release_id) SELECT gen_random_uuid(),'Reserve',product_id,7,feature_id,release_id FROM release_features",
            "INSERT INTO sprints(id,name,product_id) SELECT gen_random_uuid(),'Sprint 4',id FROM products",
            "INSERT INTO sprint_memberships(product_id,pbi_id,sprint_id) SELECT p.product_id,p.id,s.id FROM pbis p JOIN sprints s USING(product_id)",
            "INSERT INTO pbi_specifications(id,product_id,pbi_id,revision,goal,scope,rules,examples,questions) SELECT gen_random_uuid(),product_id,id,3,'Reserve once','','','','' FROM pbis",
        ):
            connection.execute(text(statement))
        query = text("""
            SELECT p.product_id, f.epic_id, p.feature_id, p.id, p.priority, p.release_id,
                   m.sprint_id, spec.id, spec.revision, spec.goal
            FROM pbis p JOIN features f ON p.feature_id=f.id
            JOIN sprint_memberships m ON p.id=m.pbi_id
            JOIN pbi_specifications spec ON p.id=spec.pbi_id
        """)
        before = connection.execute(query).one()
        command.upgrade(config, "head")
        assert connection.execute(query).one() == before
        assert connection.execute(
            text("SELECT state,started_at,capacity_minutes FROM sprints")
        ).one() == ("planned", None, None)
        assert connection.execute(
            text("SELECT promise,acceptance_record,publication_record FROM releases")
        ).one() == (None, None, None)
        assert connection.scalar(text("SELECT count(*) FROM specification_versions")) == 0

    async def run() -> None:
        try:
            async with engine.connect() as connection:
                await connection.run_sync(upgrade)
        finally:
            await engine.dispose()

    asyncio.run(run())
