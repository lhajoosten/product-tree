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
pool acquisition, pre-ping, query execution and rollback. It returns HTTP 503
when the database is unavailable. A stalled probe can cause psycopg to log
that cancellation was interrupted and close the connection. The next probe
can reconnect without restarting the API.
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
| `TELEMETRY_ENDPOINT` | Unset | Local OTLP/HTTP collector origin, development and test only |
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
Compose development stack. The readiness test uses the runner-provided
`TEST_POSTGRES_CONTAINER` to pause and resume only that disposable container.
The Docker daemon must support `docker pause`. The runner removes the container and volume on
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

## Local HTTP telemetry

Run `task app-up-telemetry` at the repository root. This starts Grafana,
then adds the backend to the Grafana network with the OTLP/HTTP endpoint
`http://grafana:4318`. For a host-run backend, start `task grafana-up` and
set `TELEMETRY_ENDPOINT=http://127.0.0.1:4318` in `backend/.env` instead.
Use a local origin without a path, query or credentials. The SDK appends
the signal paths. Omit the setting to disable export. No SDK workers start
during offline schema generation or migrations.

1. Run `curl -i http://127.0.0.1:8000/api/` and copy the returned
   `X-Request-ID`. Request a missing route to compare a rejection.
2. Open [Explore](http://127.0.0.1:3000/explore) and select Loki. After a
   few seconds, query `{service_name="product-tree-api"} |= "REQUEST_ID"`
   with the copied ID. Expect the same JSON as the single stdout event.
3. Copy `correlation.trace_id` into Tempo's trace ID search. The server
   span carries `request.id`, the route template, status and outcome.
   Only W3C `traceparent` is extracted. An upstream unsampled request
   can have correlation IDs without a stored span.
4. In Prometheus, query
   `http_server_request_duration_seconds_count{service_name="product-tree-api"}`.
   Inspect `http_route`, `http_response_status_code` and `request_outcome`.
   Readiness and liveness have `http_probe="true"`. Generate repeated
   requests across several five-second export intervals for rate and p95.

```promql
sum by (http_route, request_outcome) (
  rate(http_server_request_duration_seconds_count{service_name="product-tree-api",http_probe="false"}[5m])
)

histogram_quantile(0.95, sum by (le, http_route) (
  rate(http_server_request_duration_seconds_bucket{service_name="product-tree-api",http_probe="false"}[5m])
))
```

Tracing and logging use bounded SDK queues. Export requests have a one-second
timeout and the lifespan waits up to four seconds for shutdown. During an
outage the SDK may report errors or drop batches. Requests and stdout events
continue. Keep identifiers out of metric labels and Loki indexes. Do not
also ship stdout to this collector. It would duplicate the same events.

## HTTP wide events

Each HTTP request produces one JSON line on stdout at completion. Use the
response's server-generated `X-Request-ID` to find it. From the repository
root, collect the events separately from server access logs and diagnostics.

```bash
docker compose logs --no-log-prefix backend |
  jq -Rc 'fromjson? | select(.schema.name == "product-tree.wide-event")' > events.jsonl
jq --arg id "REPLACE_WITH_REQUEST_ID" 'select(.correlation.request_id == $id)' events.jsonl
```

To count readiness failures by service version and route, run

```bash
jq -s '
  [.[] | select(.http.status_code == 503 and .database.readiness.available == false)]
  | group_by([.service.version, .http.route])
  | map({version: .[0].service.version, route: .[0].http.route, count: length})
' events.jsonl
```

Keep captured logs private and outside version control. The allowlist below
applies to wide events. Server access logs and tracebacks have independent
content and retention requirements.

### Reading a version 1 event

| Namespace | Meaning and owner |
| --- | --- |
| `schema`, `event` | The HTTP boundary generates a UUIDv7 event ID, event type, UTC completion time and monotonic elapsed milliseconds. Outcomes are success, rejected, failure or cancelled. Severity reflects operational impact. |
| `service` | Worker configuration provides service name, API version, environment and optional build revision. |
| `correlation`, `http` | The boundary generates a request ID, records method, protocol, matched route template and observed response status. Unmatched routes and unsent status codes are absent. |
| `operation` | The route or application service that owns the behavior sets its stable name once. |
| `database.readiness` | The PostgreSQL adapter records availability and elapsed milliseconds, including pool acquisition. A liveness request omits this section. |
| `error` | The handling boundary supplies a safe code, category and handled flag. An unhandled exception is reported to the server even after an event is emitted. |
| `initiator`, `actor`, `user` | Reserved for verified originating, executing and effective user identities. Absent until identity is established. |

### Enriching a request

Inject `Recorder` from `app.api.observability` into a FastAPI route and pass
the resulting `EventRecorder` to the application service. Infrastructure
can use `current_recorder()` from `app.core.observability.recorder`, which
returns `None` outside an active request. Domain entities stay independent.
For a working example, follow `health.readiness` from `api/routes/health.py`
to `record_readiness` in `core/database.py`.

Define a feature's approved Pydantic fields alongside that feature. Register
each model once under `domain.<name>` or `dependencies.<name>` at application
composition before the first request. For example, given this feature model

```python
from app.core.observability.recorder import Registry
from app.core.observability.schema import EventContext


class ItemContext(EventContext):
    id: str
    changed: bool | None = None
    finished: bool = False


app.event_registry = Registry(("domain.item", ItemContext))
```

the operation can submit a complete model with
`recorder.add_context(ItemContext(id=item_id))` or enrich it progressively.

```python
with recorder.scope(ItemContext(id=item_id)) as item:
    try:
        item["changed"] = await update_item()
    finally:
        item.set(finished=True)
```

Pass a prevalidated model when the caller already has one. For fallible
telemetry inputs use `recorder.scope(ItemContext, id=item_id)` so validation
runs inside the recorder. Supply required fields together. Each valid patch immediately updates the
active event. The last accepted value for a feature field wins. Unknown or
invalid writes leave earlier values intact. Nested scopes close their writers
without emitting. The HTTP boundary closes the shared state and restores
the prior binding even on cancellation. Detached operations need their own
lifecycle and must not reuse a parent's recorder.

Use fixed field names and scalar values. Keep strings within 256 characters.
Document the owner, units, sensitivity and meaning of absent fields. Omit
unknown values and preserve measured zero and false. Only use trusted opaque
identifiers. Never add raw paths, query strings, headers, credentials, payloads,
SQL, exception text or private document content.

## Application failures

Raise a concrete `ApplicationException[Context]` with a validated
`FailureContext`. Its immutable `Definition` declares a unique stable code,
behavioral category and inherent retryability. Pass only occurrence data and
chain infrastructure causes with `raise ... from ...`. Consumers own retry
policy, HTTP status, event outcome and severity.

Add a `Binding` to the composition in `app/api/errors.py`. Use a `Problem`
subclass with a matching literal code and a fixed safe detail. For public
context, declare a separate Pydantic model on the response's `context`
field. Supply an independent scalar `EventContext` model for diagnostics.
Both projections read explicitly named attributes. Omit either to disclose
nothing on that channel. The single application handler enriches the current
request event. Its request ID matches both `X-Request-ID` and `request_id`.

Declare applicable responses on each route, for example
`responses=registry.responses(DataIntegrityError, DatabaseError, validation=True)`.
The generated `ApiFailure` union uses `code` to distinguish variants sharing
a status. Validation keeps list-shaped `detail` with a source and declared
top-level field where available. Other failures use a string. Readiness
retains its own 503 health body. Local debug mode retains Starlette's
tracebacks for unhandled failures and must stay disabled in deployments.
See `tests/test_errors.py` for a feature registration and projection example.
