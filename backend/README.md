# Backend

To start the backend and PostgreSQL containers from the repository root:

```bash
docker compose up --build -d backend
```

The API health check is at http://localhost:8000/api/ and its documentation is
at http://localhost:8000/docs. Use `docker compose logs -f backend` to follow
the backend logs and `docker compose stop backend` to stop the backend. Press
Ctrl+C to stop following logs without stopping the container.

`GET /api/ready` runs a PostgreSQL query with a configurable deadline (one second by default) that includes
acquiring a connection. It returns HTTP 503 when the database is unavailable.
`GET /api/live` reports whether the API process is responsive.

## Run FastAPI on the host

Start only PostgreSQL from the repository root:

```bash
task postgres-up
```

With Python 3.14 and `uv` installed, run the development server from `backend/`:

```bash
uv run fastapi dev
```

The default `DATABASE_URL` matches the local Compose database at
`127.0.0.1:5432`. To connect to another instance, set `DATABASE_URL` in the
environment or in `backend/.env` using the `postgresql+psycopg://` scheme. The
Compose backend reaches PostgreSQL at `postgres:5432`. The example credentials
are for local development.

Use `task postgres-stop` to stop PostgreSQL. The `postgres-data` volume
keeps the database between container restarts and recreations.

## Runtime settings

Run backend commands from `backend/`. Settings load once at import, before
the database engine is constructed or migrations can run. Explicit constructor
arguments take precedence over process variables, then the working directory's
`.env` file, then defaults. Names are case-insensitive. Restart the process
after changes. The example file is for local use only. Compose supplies the
backend's database URL directly and does not mount `backend/.env`.

| Setting | Default | Meaning |
| --- | --- | --- |
| `ENVIRONMENT` | `development` | One of `development`, `test`, `staging` or `production` |
| `DEBUG` | `false` | FastAPI debug responses, allowed only in development and test |
| `APP_NAME`, `APP_VERSION` | `Product Tree API`, `0.1.0` | Public OpenAPI title and version |
| `SERVICE_NAME` | `product-tree-api` | Stable service identity across deployments |
| `SERVICE_REVISION` | Unset | Optional build identifier, such as a commit SHA |
| `DATABASE_URL` | Local Compose database | SQLAlchemy `postgresql+psycopg` URL with a database name |
| `DATABASE_POOL_SIZE` | `5` | Positive number of connections retained per worker |
| `DATABASE_MAX_OVERFLOW` | `10` | Additional concurrent connections per worker, zero disables overflow |
| `DATABASE_POOL_TIMEOUT_SECONDS` | `30` | Maximum wait for a free pool slot |
| `DATABASE_READINESS_TIMEOUT_SECONDS` | `1` | Total readiness budget for acquiring a connection and running the query |

Set `ENVIRONMENT` explicitly when deploying. Staging and production require
an explicit `DATABASE_URL` and reject debug mode. Supply credentials at runtime.
Keep names, versions and any supplied revision nonblank. Omit an unknown revision.

Both timeouts accept positive, finite seconds. Keep the readiness budget below
the HTTP probe timeout (two seconds in the local Compose stack). Pool wait time
does not bound database queries or migration lock waits. Allow up to
`workers × (pool size + overflow)` connections per replica, plus capacity for
other database clients.

Offline OpenAPI export and fast tests work with the defaults and do not open
a database connection. Run them in a clean development or test environment.
The integration runner selects test mode and supplies its own disposable URL.

## SQLAlchemy

Database-backed routes use `async def` and inject an `AsyncSession` with
`Depends(get_session)` from `app.core.database`. The dependency closes the
session at the end of the request. ORM models can inherit from `Base` in the
same module. The initial database has no application tables.

The service that owns an operation wraps its queries and writes in
`async with transaction(session):`. Start the transaction before the first
query. Pass the session to functions that participate in the operation so they
use the same transaction. The context manager commits once on successful exit
and rolls back on failure, including when a constraint fails during commit.

FastAPI returns HTTP 409 for integrity conflicts and HTTP 500 for other
database driver failures. Responses omit SQL and parameter values.

## Follow logs in tmux

Run `tmux new -s backend`, then `docker compose logs -f backend`. Detach with
Ctrl+B, then D. Reconnect with `tmux attach -t backend`.

## PostgreSQL integration tests

From the repository root, run `task backend:sync` once to install the test
dependencies. Use `task backend:test` for the fast suite without Docker and
`task backend:test-integration` for the database suite. The latter requires
Bash and a local Docker daemon. CI runs the same script from `backend/` with
`bash scripts/test-integration.sh` after the fast tests.

Each invocation starts a fresh `postgres:18` container on a Docker-assigned
loopback port, waits for TCP readiness and sets `DATABASE_URL` for the test
process. It uses its own database and anonymous volume, independent of the
Compose development stack. The runner removes the container and volume on
exit, including after test failures. An unavailable database fails the run.

Put database tests in `backend/tests/integration/` and mark them with
`@pytest.mark.integration`. The transaction test uses a test-only table to
check commit visibility, rollback after a unique constraint violation and
reuse of the same session after failure.

## Schema migrations

Starting the API applies pending Alembic revisions to the configured
`DATABASE_URL` before FastAPI accepts requests. The database must already
exist and the configured role needs permissions for the pending DDL. Importing
the app or exporting OpenAPI does not open a database connection.

Startup and online Alembic commands acquire the same PostgreSQL transaction
advisory lock before inspecting the current revision. Concurrent workers wait
for the previous transaction to finish and then check the version again.
Commit or rollback releases the lock before the application starts serving.
Keep revisions transactional. Explicit commits and autocommit blocks would
release the lock early. Plan nontransactional operations separately.

### Apply and inspect

From the repository root, use `task backend:sync` after updating dependencies.
Confirm the intended database before starting the API or running migrations.

- `task backend:migration-status` shows the database revision and available heads.
- `task backend:migrate` upgrades to the single head without starting the API.
  Running it again at head leaves the schema and data unchanged.
- `task backend:test-integration` applies the real history to disposable
  PostgreSQL, checks the current revision and compares it with model metadata.
  Temporary test revisions exercise data preservation, concurrent startup
  and rollback independently of the application tables.

The initial revision directory is empty. The first feature that needs a table
owns its model and revision. Until then an empty head list is expected.

### Author and review a revision

Work from `backend/` against a local scratch database at the current head.
Ensure model modules are imported when `app/migrations/env.py` loads so their
tables are registered in `Base.metadata`, including for standalone commands.

1. Run `uv run alembic upgrade head` and update the models.
2. Run `uv run alembic revision --autogenerate -m "describe the change"`.
   Omit `--autogenerate` for a hand-written revision.
3. Review both directions in `app/migrations/versions/`. Check for unintended
   drops, renames, missing backfills and compatibility with running workers.
   Format with `uv run ruff format app/migrations/versions`.
4. Inspect `uv run alembic history --verbose` and preview the SQL with
   `uv run alembic upgrade base:head --sql`. For an incremental preview,
   replace `base` with the previous revision ID.
5. Apply on the scratch database, then run `uv run alembic current --check-heads`
   and `uv run alembic check`. Test with representative existing rows and
   commit the reviewed revision with its model changes.

### Recover from a failed upgrade

Startup fails on a database or migration error. Inspect the error, check the
target and connection privileges, and compare the current revision with
history. A failed transactional upgrade rolls back its schema changes and
version updates. Resolve the cause and retry the explicit upgrade before
restarting. Preserve the volume and applied history. Never stamp past a
failed change. If a repair could affect existing data, verify a backup and
rehearse the repair on a copy first.
