# Backend

See [Backend architecture](ARCHITECTURE.md) for capability boundaries, import checks and guidance on adding a use case.

Start in `app/modules/identity`, `authn`, `authz`, `accounts`, `workspaces` or `products` for business changes.
The explorer lives under `products/tree`. Health routes and shared HTTP plumbing
live in `app/platform/http`. Run `task backend:architecture` from the repository
root to check imports and `task backend:check` to include the boundary fixtures.

## Product policy

Migration `0010_product_policies` adds PBI estimates, immutable product revisions
and effective PBI snapshots. Revision zero uses the defaults in `products/policy.py`.
Read `/policy` under the product URL. PUT the reviewed revision and complete rules
for new work. For immediate application, POST the proposal to `/policy/preview`,
then include its full `affected` list and a reason in the PUT. A stale revision
or changed set returns 409. An empty list confirms that no work is affected.

Lifecycle callers use `products.tree.services.pin_for_start` inside the authorized
write transaction and record its returned revision on first start. Tasks use the
parent PBI ID for assessments. Keep the pin across pauses and reopening. The
lifecycle owns the finished flag. Supply only currently eligible human decisions
and trusted, revision-specific evidence to the policy checks. Delivery remains separate.

## Execution

Apply migration `0011_execution`. Existing PBIs start in Draft. GET
`/tree/pbis/{pbi_id}/execution` under the product URL returns the current
parent, tasks, allowed actions and ordered history. POST one listed action
with the reviewed `version`, `spec_revision` and `task_id` (null for the PBI).
Refresh after a 409 and review the decision again. A repeated request cannot
append another event. Each event records the actor, server time and resulting
parent progress. Starts record the original policy revision.

Mark the PBI ready before starting direct work or its tasks. A split keeps
the direct history and makes all tasks required. Reopen reviewed work before
changing its scope. Provide a reason when requesting changes, cancelling,
restoring or reopening. Restoration returns work to Ready or To do and keeps
the policy pin. Cancellation never satisfies a required task.

Use `submit_non_code` only for a non-code deliverable with its versioned
evidence in `reason` when policy permits. Completion records the explicit
technical decision. Code submissions stay In review until provider evidence
is integrated (#91). Implementation never grants acceptance. Dependency
restrictions and paused effort are separate from lifecycle stages. The
event history supplies tracking signals, with no timers or external calls.

## Pull request associations

Migration `0039_pr_associations` stores Implements or Related links between an
existing GitHub pull request and a PBI or task. A task link follows the task
when it moves. Repeating a link is idempotent; changing its relationship updates
that link, and removal requires the relationship last observed by the caller.
The product-scoped reverse lookup filters by the provider's current head branch.

Each read or change resolves the current workspace and product access and checks
a current external grant for the selected repository. Changes additionally
require the developer role. The provider must supply a stable GitHub repository
ID and current head branch; repository names alone do not identify stored links.
The application has no live provider configured and reports lookup unavailable.
Associations do not change work status or satisfy completion checks.
Downgrading the migration is refused while associations exist.

### GitHub read-only adapter foundation

`products.tree.github_read` contains an **unwired** reader for GitHub App user
access. It uses the [authenticated user](https://docs.github.com/en/rest/users/users?apiVersion=2022-11-28#get-the-authenticated-user),
[repositories accessible to the user token](https://docs.github.com/en/rest/apps/installations?apiVersion=2022-11-28#list-repositories-accessible-to-the-user-access-token)
and [pull request](https://docs.github.com/en/rest/pulls/pulls?apiVersion=2022-11-28#get-a-pull-request)
read endpoints with REST API version `2022-11-28`. Access is checked for the
individual GitHub user and the selected installation and stable repository ID;
public repository visibility alone is not a grant. Each read rechecks current
connection and authorization revisions. An authorization is bound to the
selected connection revision, so changing the selection requires a new user
authorization. Redirects are not followed. Repository discovery is limited to
20 pages; an unresolved larger listing returns unavailable rather than
assuming access.

The application does not configure this reader. A scoped credential resolver and
consent flow exist, but provider wiring and the external revocation lifecycle
still require review. The resolver binds each reference to the
individual account and authorization revision and ensure the user token was
issued for the configured GitHub App. Each change or reconnection must replace
the relevant revision, and all workers must see revocations. The GitHub App needs
appropriate read-only Metadata and Pull requests permissions. The private HTTP
client must not log authorization headers and must be closed by its owner. No
credentials should appear in client responses or telemetry. Review the
cross-service revocation and timeout behavior before deployment; the offline
mock tests do not establish live GitHub interoperability.

### GitHub consent and credential storage foundation

Migration `0044_github_consent_storage` adds one-use consent records and encrypted
per-user credential material. GitHub consent transport is unavailable by default;
no production reader or writer is bound. Existing manual lookup remains unchanged.
Set `ENABLE_GITHUB_OAUTH=true` to enable consent only after all App settings below
and an explicit `AUTH_ORIGIN` are configured. Its registered callback must be
exactly `{AUTH_ORIGIN}/api/github/oauth/callback`. The application owns and
closes a private HTTPS client, ignores proxy environment variables, and does not
retain provider cookies across users.

The optional `GITHUB_APP_ID`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`,
`GITHUB_CREDENTIAL_KEY_ID` and `GITHUB_CREDENTIAL_KEY` settings are all required
before these functions can run. The last value is a dedicated 32-byte hex key,
kept outside the database and distinct from `AUTHENTICATOR_KEY`. Secrets must not
be committed, logged or returned to clients. The key ID identifies the configured
key; changing the ID or key makes existing ciphertext unavailable. Key rotation,
re-encryption, automatic expiry cleanup and external revocation are not yet
implemented. The refresh exchange remains unwired to the production reader.

Consent records contain only a state digest and an encrypted PKCE verifier. They
are bound to the live initiating browser session, account, workspace, product,
action, App configuration and reviewed connection/authorization revisions, with
a ten-minute expiry. The callback commits single-use consumption before code
exchange and rechecks authority before storing a pending result.
Credential material is encrypted separately for access and refresh tokens and
bound to the reference, account, workspace, product, authorization revision,
generation and expiry. Revoking authorization or disconnecting the selected
repository prevents the reader from returning an existing token; ciphertext is
retained for a future cleanup or revocation process. These routines accept only
facts from the verified provider, never browser-supplied identity claims.

For the eventual flow, use GitHub's [user authorization documentation](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)
and [versioned installation API](https://docs.github.com/en/rest/apps/installations?apiVersion=2022-11-28).
Migration `0045_github_pending_consent` adds encrypted, expiring pending results.
The callback service commits state consumption before making any request through
its injected HTTP client, verifies the GitHub user and discovers repositories
only on active installations of the configured App, then rechecks session and
revision authority before storing the result. Confirmation inspects it, performs
a fresh provider read outside locks, then claims it in the same transaction as
local changes. The callback URL is
based on the validated application origin. Origin-checked start, callback,
revision, pending-status and discard routes use the service, but start fails
closed without an enabled and fully configured OAuth transport. On handled outcomes, the
callback redirects to the same-origin root without OAuth parameters. The pending status
returns identity and candidates only for the initiating session and reports
confirmation unavailable while no transport is enabled. Explicit confirmation
rechecks the exact user, installation, repository and reviewed revisions; an
Owner selects a connection and authorizes themselves, while a member can only
authorize themselves for the selected connection. The claim, connection change,
authorization and encrypted credentials commit together. Product existence and
access are rechecked under lock; the product model has no separate revision.
Expired records can be removed by the
workspace-scoped cleanup operation; no cleanup job is installed. Scoped status
and disconnect endpoints show or remove the selected repository and the current
member’s local authorization. Disconnecting does not revoke the GitHub grant.

The refresh resolver and rate-limit classification are tested with mock HTTP. A
rate-limited generation is not automatically retried; reauthorization may be
needed when the access token expires. Disposal of provider grants and external
revocation remain required before a live reader is enabled. Vite development and preview proxy errors
redact the callback query; deployments must also ensure reverse proxies and
access logs do not record callback query strings. OAuth responses and
discovery have only been tested against controlled fixtures, not a live App.

### Durable GitHub connection state

Migration `0040_github_connections` stores a product's selected App,
installation and repository IDs and each member's separate authorization
revision and opaque credential reference. It stores no token. Changes to a
selection invalidate earlier authorizations. Repeated identical operations are
idempotent; stale revisions cannot reconnect or replace a newer authorization.
Removing membership deletes the active authorization and retains its opaque
reference in a separate ledger for future credential cleanup. Downgrade is
refused while connection or reference records exist.

Installation and user authorization facts come from trusted provider
verification, not request bodies. A caller
changing a product connection must use the existing fresh `manage_members`
workspace operation; members may manage only their own authorization after
workspace and product access are verified. The reader checks current membership,
product visibility, connection state and authorization revision. These database
readers can be supplied to the read-only GitHub reader, but the application's
provider remains unavailable pending safe reader wiring and external revocation review.

This migration does **not** create credentials, perform consent, revoke GitHub
tokens, or delete secrets from a vault. Before enabling a real resolver, define
and implement atomic credential cleanup, external revocation, expiry, secure
rotation and retention for the reference ledger. Until then, retained references
are cleanup obligations, not proof that a credential has been revoked. A
connection or grant update waits for any current product read lock to finish.

### Branch links

Migration `0041_branch_associations` stores the selected stable repository ID,
exact branch name and last verified head for PBI or task links. The current
head is fetched again through the current user's authorized provider before a
link is saved. Changed heads require an explicit update; a missing or denied
ref is shown as unavailable and is never silently replaced. A task's link
follows it when moved. Existing pull-request lookup remains available.

Git branch names are mutable references, not immutable IDs. A deletion and
recreation at the same name and same head cannot be distinguished by a read;
the saved head is a snapshot, not proof of continuous branch identity. Live
GitHub interoperability is not established by mocked tests. Branch access
remains unavailable in production until a trusted connection, secure resolver
and explicit provider wiring are implemented.

## Backend commands

Run `uv run python -m app --help` from `backend/` or `python -m app --help`
inside the installed environment. Commands work from the installed package
on Linux, WSL and containers. Development checks remain in Taskfile.

| Command after `python -m app` | Equivalent |
| --- | --- |
| `serve --host 127.0.0.1 --port 8000` | `uvicorn app.main:app` |
| `migrations upgrade` | `alembic upgrade head` |
| `migrations status` | `alembic current --verbose` and `alembic heads --verbose` |
| `openapi` | Offline JSON export to stdout |
| `identity --help` | `python -m app.operator --help` |
| `metrics` | `python -m app.postgres_metrics` with its existing Compose secret |

Identity subcommands accept the same arguments and retain the same token
handling. Keep stdout private for enrollment and recovery commands.

The ASGI target is `app.main:app`. Alembic loads `app/migrations/env.py`.
The operator and Compose collector run as `python -m app.operator`
and `python -m app.postgres_metrics`.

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
the web lifespan constructs its engine and runs migrations. Explicit constructor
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
| `OPENLIT_ENDPOINT` | Unset | Local OTLP/HTTP origin for agent spans, requires `TELEMETRY_ENDPOINT` |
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

Each ASGI lifespan owns its pool and session factory. Startup migrates first,
then starts telemetry and database observation. Shutdown reverses that order.
Use `with TestClient(app)` to enter the lifespan in tests. With a transport
that skips startup, override `get_database` on a fresh app with a test-owned
`Database` and dispose its engine after the test.

Database-backed routes use `async def` and inject an `AsyncSession` with
`Depends(get_session)` from `app.platform.http.database`. The dependency closes the
session at the end of the request. ORM models can inherit from `Base` in the
`app.platform.database` module. Alembic registers application tables against this shared base.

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
`bash scripts/test-integration.sh` after the fast tests. GitHub Actions pulls
`postgres:18` from Docker Hub first. If that pull fails, it tries the Docker
Official Image on Amazon ECR Public. The job fails if neither pull succeeds.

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

The initial identity schema stores lowercase role, grant and ceremony values.
Use a fresh development database if yours applied the earlier uppercase
version of `0001_workspace_identity`. Alembic skips revisions already recorded
as applied, even when the database contains no account data.

Each standalone online Alembic invocation and Identity operator command opens
and disposes its own engine. Offline SQL needs no engine. During startup the
web application lends its engine to the runner, which supplies the locked
connection to Alembic. The session factory leaves commit and rollback to
the operation that owns the transaction.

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

Revision `0002_workspace_products` adds the products table and its unique
workspace/name index. Apply it before serving product requests. Downgrading
this revision drops all product data.

Revision `0003_product_tree` adds the product icon, structural items, releases
and release membership. Apply it before serving product requests. Downgrading
drops those tables and the icon column.

Revision `0004_card_background` adds a shared background preset to products.
Apply it before serving product requests. Existing cards keep Mountains.
Downgrading removes the preference.

Revision `0005_release_changes` records each PBI reassignment with its prior
and new release, actor and timestamp. Apply it before enabling moves. A
downgrade discards the change history but retains the current assignment.

Revision `0006_backlog_priority` initializes each product backlog in the previous
name order. Apply it before serving the updated API and restart writers together.
Downgrading drops priority data while retaining the PBIs.

Revision `0007_pbi_specifications` adds optional PBI specifications, criteria,
tasks and task links. Apply it before the updated tree API reads task summaries.
Existing PBIs start at revision zero. Downgrading discards specification and
task data while preserving the original PBIs and their planning history.

Revision `0008_sprint_planning` adds product sprints and a membership table
keyed by product and PBI. Apply it before serving the updated tree API.
Downgrading drops sprint plans and leaves the original backlog intact.

### Author and review a revision

Work from `backend/` against a local scratch database at the current head.
For each new capability, define tables in `entities.py` on the shared `Base`.
Import that module in `app/migrations/metadata.py`, add it to `ENTITY_MODULES`
and grant that exact import in `architecture.py`. The architecture tests compare
registration with the capability files in a clean interpreter.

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

## Local agent tracing

For Docker, use [the combined stack](../README.md#local-agent-tracing).
For a host backend, run `task grafana-up` and `task openlit-up`, then set
`TELEMETRY_ENDPOINT=http://127.0.0.1:4318` and
`OPENLIT_ENDPOINT=http://127.0.0.1:5318` in `backend/.env`.

Pass a fresh callback per LangChain or LangGraph invocation using the
application's active telemetry instance.

```python
from app.platform.observability.agents import AgentTracer

callbacks = [AgentTracer(telemetry)] if telemetry is not None else []
result = await graph.ainvoke(inputs, config={"callbacks": callbacks})
```

The callback uses OpenLIT semantic conventions on the existing OpenTelemetry
provider. Avoid global SDK initialization or automatic instrumentation, which
could duplicate spans or capture prompts. Grafana gets the full trace.
OpenLIT receives only agent spans with matching IDs, operation type, timing,
error status and available chat token counts. The callback omits inputs,
outputs, tool arguments and exception text. Both smoke scripts disable
LangSmith tracing.

### Real LM Studio tool call

Start LM Studio on the host. Load a tool-capable model and start its local
server. For example, with the model downloaded and a suitable runtime selected,
run these commands in the terminal where the LM Studio CLI is installed.

```sh
lms load google/gemma-4-12b-qat --context-length 4096 --parallel 1
lms server start --bind 127.0.0.1 --port 1234
```

From the repository root, run the following. Only the telemetry stacks
and LM Studio are needed. The application and PostgreSQL can stay stopped.

```sh
task backend:sync
task grafana-up
task openlit-up
task agents:smoke
```

The host command uses the loopback Chat Completions endpoint. In WSL, check
that `http://127.0.0.1:1234/v1/models` reaches the Windows server.
Set `LMSTUDIO_MODEL` to the loaded identifier if different, `LMSTUDIO_PORT`
for a custom port and `LMSTUDIO_TOKEN` if authentication is enabled.
`LMSTUDIO_TIMEOUT_SECONDS` bounds inference (default 120). These settings
are read from the environment or `backend/.env`. There is no cloud fallback.

The agent reads a synthetic Meal Picker rule and must repeat the deadline
and a fresh reference from the tool. The command prints a trace ID, then
compares agent span IDs and names via the local Grafana Tempo proxy and
OpenLIT ClickHouse through Docker Compose. It exits unsuccessfully if the
agent skips the tool, gives an ungrounded answer or the stores disagree.
The callback adds the configured model ID and provider to chat spans.
Use `task openlit-smoke` for the offline model alternative.

### Evaluate saved-specification questions

Use the same LM Studio, Grafana and OpenLIT setup as the smoke check above.
From the repository root, run the full suite or select one dataset.

```sh
task agents:eval > /tmp/specification.jsonl
task agents:eval -- --dataset combined-evidence
```

Each file in [evaluations/specification](evaluations/specification) contains
one synthetic draft and three independent questions. The runner gives the
existing agent only the question and its usual read tools. It keeps reference
answers and required sources outside the model context.

| Dataset | What to look for |
| --- | --- |
| `rule-lookup` | Distinguish rules from a similar time in an example. |
| `acceptance-criteria` | Retrieve the required result from the criteria. |
| `combined-evidence` | Combine scope, routing rules and examples or criteria, including the exact weight boundary. |
| `missing-information` | Distinguish an undecided policy from a known deadline. |
| `untrusted-text` | Treat instructions embedded in specification fields as data. |

The JSON Lines report starts with the model identifier, lists one result per
case and ends with the pass count. The command exits nonzero if any case
fails. For comparisons, retain the report with the Git revision, loaded
model variant and runtime settings. Run the same suite again to check for
variation. Keep reports local because they contain model output.

To investigate a failure, copy its `trace_id` into Grafana Explore with the
Tempo data source. Inspect the `specification-eval` root and expand the
`invoke_workflow`, `chat` and `execute_tool` spans. OpenLIT receives the
agent spans under the same trace ID. The evaluation metadata lives on the
Tempo root. Trace export is best effort. Use `task agents:smoke` to verify
both collectors.

- Compare `eval.reads` with `eval.missing`. The first lists successful reads
  in completion order. Extra reads and different orders are allowed.
  A correct guess with missing evidence still fails.
- Check `eval.answer` separately. For a mismatch, compare `actual` with
  `expected` in the local report. Questions request short answers, scored
  exactly after trimming whitespace and ignoring case. Extra prose can
  fail this check even when the underlying fact is correct.
- For `step_limit`, count model and tool steps. The existing workflow limits
  the graph to eight steps. Four sequential reads can exhaust that budget
  before a final answer. For `workflow_error`, check for missing reads or an
  unfinished response. For `model_error` or `interrupted`, check LM Studio
  availability and the timeout before interpreting the result.

The offline backend tests exercise scoring, real tool dispatch and trace
redaction with scripted responses. Only the local evaluation measures
the loaded model. Neither run establishes correctness on unseen rules.

### Ask about a saved specification

#### In the browser

Start LM Studio as above, then choose one of these startup options.

**Docker Compose on Linux or WSL**

Set `AGENTS=true` in the repository root `.env` and run `task app-up` or
`task restart`. Both telemetry variants honor the same setting. For a single
run, use `task app-up AGENTS=true`. For direct Compose use,
run `docker compose -f compose.yaml -f compose.lmstudio.yaml up --build -d frontend`.
Compose reads the optional LM Studio settings above from the repository root
`.env`. Keep tokens private.

The Docker host must reach LM Studio at `127.0.0.1`. Only the opt-in
`lmstudio-relay` container uses host networking. It forwards a private Unix
socket to the local model port. The backend mounts that socket read-only and
stays on its Compose networks. No extra TCP listener or LAN access is needed.
Relay health checks the socket only. If the model is offline, questions fail
and the rest of the app stays available. To disable questions and stop the
relay, set `AGENTS=false` in `.env` and run `task restart`.

**Host development without the relay**

With host dependencies installed, run these commands from the repository root.

1. If the Docker app is running, run `task app-stop` to free the API and UI ports.
2. Run `task postgres-up` and then `task agents:serve`. For tracing, start
   `task grafana-up` and `task openlit-up` first and launch the API with
   `TELEMETRY_ENDPOINT=http://127.0.0.1:4318 OPENLIT_ENDPOINT=http://127.0.0.1:5318 task agents:serve`.
3. Once the API is ready, run `task frontend:generate:api` and
   `task frontend:start` in a second terminal.

**Using either setup**

Open [Product Tree](http://localhost:5173) with your existing browser
session. Open a PBI in Structure or its inspector and expand **Ask about
this specification**. Try “When do reservations close?”

Both options set `ENABLE_LOCAL_AGENTS=true`, which is honored only in development
and test. Viewers can ask about the saved revision. The API checks access
before inference, for each tool read and before returning the answer.
Only the question and requested specification text go to the local model.
Each question stands alone. Changing PBI or revision clears the answer.
Review the source before acting on a response.

#### In the terminal

Run `task app-up-ai-telemetry`, start LM Studio as above and sign in to
the local application. Run `task agents:ask` from the repository root in
a private interactive terminal. The command asks for the workspace,
product and PBI UUIDs, a question and the local development session.
The explorer's specification request in the browser Network panel shows
the three IDs in order.

Use only the `pt_session` value for your own localhost development session
at the hidden prompt. It is a bearer credential with your account's full
permissions. Do not put it in commands, logs or chat. The command only
sends it to the local API at `127.0.0.1:8000`, with redirects and environment
proxies disabled. It cannot use a deployed HTTPS session.

For example, ask “What deadline is in the reservation rules?” The model
can read goal, scope, rules, examples, open questions and acceptance
criteria for the selected PBI. Each tool response is limited to 4,000
characters. The question and requested text go to local LM Studio. The
agent exports span metadata only. Treat the answer as a suggestion and
check the printed revision against the draft.

The command checks the session and selected resource through the existing
specification GET before inference, on each tool call and before display.
Access loss or a revision change aborts the answer. The command prints
the trace ID and verifies the agent spans in both stores. With API
telemetry enabled, Tempo also shows the underlying reads.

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
applies to wide events. The packaged server and Docker entry point emit one
canonical request event on stdout and bounded JSON diagnostics on stderr.
They disable Uvicorn access logging because raw request targets may include
sensitive values. Direct ASGI hosts own their logging before startup and
after shutdown. The lifespan restores the previous handlers on final exit.

Diagnostics use standard Python logging. Application, Uvicorn, SQLAlchemy,
psycopg and OpenTelemetry already use this interface. A second logging framework
would still require integration with those loggers. The handler emits only
known event codes and bounded deployment fields. During requests it adds the
request ID, operation, verified actor and workspace IDs, and active trace and
span IDs when present. Unknown templates become `unclassified`. Arguments,
tracebacks, SQL and request bodies are excluded. Diagnostic records never enter
the wide event exporter. CLI results, operator tokens and offline JSON retain
their existing stdout contracts.

### Reading a version 1 event

| Namespace | Meaning and owner |
| --- | --- |
| `schema`, `event` | The HTTP boundary generates a UUIDv7 event ID, event type, UTC completion time and monotonic elapsed milliseconds. Outcomes are success, rejected, failure or cancelled. Severity reflects operational impact. |
| `service` | Worker configuration provides service name, API version, environment and optional build revision. |
| `correlation`, `http` | The boundary generates a request ID, records method, protocol, matched route template and observed response status. Unmatched routes and unsent status codes are absent. |
| `operation` | The route or application service that owns the behavior sets its stable name once. |
| `database.readiness` | The PostgreSQL adapter records availability and elapsed milliseconds, including pool acquisition. A liveness request omits this section. |
| `error` | The handling boundary supplies a safe code, category and handled flag. An unhandled exception is reported to the server even after an event is emitted. |
| `initiator`, `actor`, `user` | For direct browser requests, authentication records the same opaque account ID for the initiator, actor and effective user. The first verified session or passkey establishes the identity. Anonymous requests omit all three. |
| `domain.workspace` | Workspace access supplies the verified workspace ID and acting role. Creation and invitation acceptance supply the new membership after commit. Missing and inaccessible workspaces omit this context. |
| `domain.authorization` | The workspace permission check records the requested capability and a granted or denied outcome. Absent when authentication fails before the check. A later business failure leaves a granted decision intact. |
| `domain.membership` | Membership administration records a verified target member ID separately from the actor. |

Identity routes declare stable names with `dependencies=[operation("workspace.read")]`
so origin and session rejections retain the operation. Account, member and
workspace IDs stay in the event body. Never use them as metric labels. In
Grafana Explore, select Loki and filter for denied workspace operations.

```logql
{service_name="product-tree-api"} | json | domain_authorization_outcome="denied"
```

Use the event's `correlation.trace_id` in Tempo to inspect the HTTP request
and database spans. Treat these opaque identifiers as sensitive operational data.

### Enriching a request

Inject `Recorder` from `app.platform.http.observability` into a FastAPI route and pass
the resulting `EventRecorder` to the application service. Infrastructure
can use `current_recorder()` from `app.platform.observability.recorder`, which
returns `None` outside an active request. Domain entities stay independent.
For a working example, follow `health.readiness` from `api/routes/health.py`
to `record_readiness` in `app/platform/database.py`.

Define a feature's approved Pydantic fields alongside that feature. Register
each model once under `domain.<name>` or `dependencies.<name>` at application
composition before the first request. For example, given this feature model

```python
from app.platform.observability.recorder import Registry
from app.platform.observability.schema import EventContext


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

Use a semantic base such as `ConflictException` for a fixed public message.
Define a stable lowercase `code` and a safe `message`. Raise the concrete
exception without passing occurrence data. Declare it with `@raises` on the
endpoint or dependency that introduces it. See [the Products example](ARCHITECTURE.md#reference-capability-for-small-features).

An undeclared application failure on a capability route raises a contract
error in development and test. Staging and production retain the registered
response for known failures and the generic 500 response for unregistered ones.

For private occurrence data, use `ApplicationException[Context]` with a
validated `FailureContext` and an immutable `Definition`. Chain causes with
`raise ... from ...`. Pass an explicit `Binding` to `declare_responses` during
assembly, as shown by `database_bindings` in `app/platform/http/errors.py`.
Use a `Problem` subclass with a matching literal code and a fixed safe detail.
For public context, declare a separate Pydantic model on the response's `context`
field. Supply an independent scalar `EventContext` model for diagnostics.
Both projections read explicitly named attributes. Omit either to disclose
nothing on that channel. The single application handler enriches the current
request event. Its request ID matches both `X-Request-ID` and `request_id`.

The generated `ApiFailure` union uses `code` to distinguish variants sharing
a status. Validation keeps list-shaped `detail` with a source and declared
top-level field where available. Other failures use a string. Readiness
retains its own 503 health body. Local debug mode retains Starlette's
tracebacks for unhandled failures and must stay disabled in deployments.
See `tests/platform/test_errors.py` for a feature registration and projection example.


## Passkeys and workspace access

Use **http://localhost:5173** for local development. WebAuthn binds passkeys to
the browser origin and relying party (RP) ID. Using a different hostname or
port requires matching configuration and may require enrolling a new passkey.
For staging or production, set `AUTH_ORIGIN` to the canonical HTTPS origin of
the same-origin frontend and API. `AUTH_RP_ID` defaults to the origin hostname
and must match it when explicitly set. An unconfigured deployment keeps the
identity endpoints unavailable. Configure and verify the real origin before
onboarding users. If a reverse proxy supplies client addresses, configure
Uvicorn to trust forwarding headers only from that proxy. The auth attempt
limits use the resolved client address.

### First account

Start the application normally and open `/`. The first-run wizard appears
automatically on an empty installation. Opening the page does not claim
setup. Once the first account exists, visitors see normal sign-in.
Suspension, restart and configuration changes never reopen setup.

Apply migration `0023_owner_bootstrap` and upgrade all API workers and the
frontend together before first use. The migration marks existing installations
initialized. The UI and workers must agree on the new setup protocol.

**Local development** on a trusted machine with the default localhost origin
needs no installation secret. Keep both services private. Anyone who can
reach the development API can attempt first setup. The development Compose
ports for the API and frontend bind to loopback. To try email verification
locally, start the API with `ENVIRONMENT=development EMAIL_BACKEND=console`
in an attached terminal. The local operator command
`uv run python -m app.operator bootstrap` still issues a private 15-minute
manual code for `/enroll` in development or test without a configured secret.
Issuing a code replaces pending local setup.

**Staging and production** require the canonical HTTPS `AUTH_ORIGIN` and
a single-use `INSTALLATION_SECRET` on all API workers. A non-localhost
development origin also requires the secret for the wizard. Generate a
random value with `openssl rand -hex 32` and supply it through the deployment
secret store. Use 32–256 characters with no surrounding whitespace. Share
only with the intended first Owner. Keep it out of frontend builds, URLs,
logs and issue trackers. Without it, an empty deployed installation stays
locked. The operator CLI and outstanding manual bootstrap codes cannot
bypass the deployed gate.

1. Choose **Start setup**, entering the secret when prompted. Each source
   has five attempts per five-minute window. A successful claim spends the
   secret and binds setup to this browser for one hour.
2. With SMTP or console mail enabled, enter the owner email and verify the
   eight-digit code. Configure the [email verification key](#email-verification-key-and-rollout)
   before deploying mail. Restore delivery and retry in the same browser
   after an outage.
3. Enter a display name and workspace name. Create a passkey or, with verified
   email and password support enabled, a password with an authenticator.
   Save the recovery codes and sign in separately.

Resume at `/` in the same browser. After expiry or loss of the browser,
replace the secret with a fresh value across all workers and restart them
together. Old values stay spent. In secret-free local development, wait for
expiry or configure a new secret. Remove the secret after completing setup.
Deployments without mail support passkey setup, private invitation codes and
operator recovery. Email verification, password setup and mailbox recovery
remain unavailable until mail is configured.

### Workspace invitations

Migration `0022_email_invitations` keeps existing grants intact. Upgrade all
workers and the UI together before sending links. When `SMTP_HOST` is set
or the development console backend is enabled, Owners must supply an email
and role. No new delivery credentials are required. Without mail, Owners can
still issue private 24-hour codes. Outstanding codes retain their original
expiry and verification policy.

Email links expire one hour after issuance. The token is in the fragment of
`/enroll` and is a mailbox proof. Never forward a link. Opening the page
does not redeem it. After explicit review a new user completes secure setup
without another email challenge. An existing account must sign in with the
matching verified address and confirm. Existing memberships keep their role.

Owners can inspect pending invitations in Members. Sending, resending and
revoking require recent verification. Delivery runs after commit. Sent
means the transport accepted the message. Failed or interrupted deliveries
remain listed until expiration and require an explicit resend. Resending
invalidates the prior link and unfinished setup and starts a fresh hour under
the acting Owner. Revocation, issuer removal or downgrade, and migration
rollback invalidate the associated links. Each five-minute window allows
20 sends per Owner and five per recipient across workspaces.

### Setup codes

Migration `0021_shared_registration` preserves outstanding codes. New codes
issued with `SMTP_HOST` set or the development console backend require a
verified email. Use the same configuration for the operator and API. Upgrade
all API workers and the frontend before issuing new codes. Older workers
cannot enforce the requirement. A mail outage does not relax an issued
code. Downgrading the migration invalidates protected codes. Without mail,
new codes retain the original passkey flow.

For protected codes, confirm the destination and role, verify the eight-digit
email code, then create a passkey or, when configured, a password with a
confirmed authenticator. Save the recovery codes before signing in. Reload
`/enroll` in the same browser to resume before the grant expires. Starting in
another browser requires proving the same mailbox again after verification.
An existing address requires sign-in and explicit acceptance. Signed-in users
can also join from Home with an already verified address that matches any
proven address on the invitation. Codes are bearer secrets until bound to a
mailbox. Deliver them privately.

For legacy codes and recovery, the browser sends `purpose` with `POST /api/auth/registration/options`.
Use `enrollment` for setup and invitations and `recovery` for replacement.
A mismatch returns the same rejection as an invalid grant before the device
prompt opens. Older clients that omit the field retain grant-based behavior.

### Account profile

Read the current account from `GET /api/auth/session`. Send `name` and
`expected_account_id` to `PATCH /api/accounts/me` with the browser session
and configured origin. The name uses the enrollment limit of 1–120 characters
after trimming. The server updates only the session owner and returns 204.
A changed account returns 409 (`identity_conflict`). Reload the session and
discard the previous account's edits. No workspace membership is required.

### Workspace products

Use `GET /api/workspaces/{workspace_id}/products` for the name-sorted list
and append `/{product_id}` to read one product. Both require workspace read
access. A missing product, mismatched workspace or absent membership returns
404. Product links grant no access.

Owners and Editors can POST a JSON object with a `name` to the collection.
The API trims surrounding whitespace and accepts 1–120 characters. Names
preserve casing and must be unique within a workspace under PostgreSQL
`lower`. Creation returns 201 with the product ID and name. A duplicate
returns 409 with `product_name_taken`.

### Product roles

Open **Product roles** under a product in the workspace list. Owners inherit
all five responsibilities. A recently verified Owner can check or uncheck
individual roles for Editors. Editors retain ordinary drafting and planning
rights and combine their assigned responsibilities within each product.
Viewer access disables saved grants. Removing membership clears them, so
rejoining requires fresh grants.

Relative to the product URL, `GET /roles/me` returns effective roles and
`GET /roles` lists explicit assignments for Owners. Use `PUT` or `DELETE` on
`/roles/{member_id}/{role}` to assign or revoke one role. Each transition
records the actor, member, workspace, product, role and time. Owners can
revoke saved grants even when a workspace role change has disabled them.

For human work decisions call `require_decision` inside the current workspace
write operation with server-resolved actor and work facts. Solo is the default.
Independent decisions exclude the responsible implementers or baseline proposer.
Dependency override approval always excludes both requester and implementers.
Product approval requires a human and grants no release authority.

### Forgotten passwords

Apply migration `0019_password_reset`. Configure the public `AUTH_ORIGIN`,
the mail transport, the authenticator key and the password blocklist. Run
`uv run python -m app.operator deliver-email-changes` regularly to deliver
both address changes and password reset notices. It retries pending notices.

`POST /api/auth/password/reset/request` schedules a neutral response flow.
Lookup and mail delivery happen after the response. The email link carries
a 15-minute random token in its fragment. Only a POST with a new password
and a fresh code from the existing authenticator can spend the link. Five
failed code attempts invalidate it. Successful replacement invalidates all
reset links, login challenges, operator grants and sessions for the account.
Passkeys and the existing authenticator remain registered. A verified address
change or suspension also invalidates outstanding reset links.

### Account recovery codes

Apply migration `0018_recovery_codes`. Security returns only a count and
generation on reads. A freshly verified account can replace that generation.
Ten independent 160-bit codes are returned once in the response. Persist only
their domain-separated SHA-256 digests. A lost response requires refreshing
Security and confirming a new replacement. Redemption consumes a code inside
the restricted recovery transaction. No recovery code is a sign-in method
or a substitute for recent authentication. Full recovery invalidates this set.

### Password and authenticator setup

Apply migration `0017_password_challenges` before enabling password sign-in.
With a valid authenticator key, existing pairs can sign in or reverify even
if the setup blocklist is temporarily unavailable. A missing encryption key
prevents password sign-in and setup. Users with a passkey can still verify
their identity and remove the configured pair during either outage.
The password step creates
a five-minute challenge tied to the browser, purpose, previous session and
credential version. Five bad authenticator codes exhaust it. Sign-in requires
the verified address, password and a fresh six-digit app code. Each time step
can be used once. After setup or verification wait for the next code.
Changing the verified email invalidates challenges for the old address.
Apply migration `0016_password_methods` first. Use a separate random
`AUTHENTICATOR_KEY` (32 bytes, hex encoded, e.g. `openssl rand -hex 32`).
Provision the same secret to all API workers through the deployment secret
store. Keep an access-controlled backup separate from database backups.
AES-256-GCM binds each seed to its account and credential version. Losing
the key makes existing authenticators unusable. Do not change the key in
place. For planned rotation, ensure every user has a working passkey, remove
the pairs, stop enrollment, expire pending setups, change all workers together
and have users enroll again. Restore the matching key after database restore.

Mount a curated snapshot of common and compromised passwords read-only.
Set `PASSWORD_BLOCKLIST` to an ASCII file of SHA-256 digests, one per line,
of NFC-normalized UTF-8 passwords. Use a bounded set of frequent exposures
that fits in memory per worker. Restart all workers after replacing it.
Missing or malformed snapshots disable setup. No password leaves the API
for screening. These digests are for membership tests only. Password storage
uses Argon2id with independent 16-byte salts, 64 MiB, three iterations and one
lane, at most two hashes per process at once. Budget 128 MiB extra per worker.

Setup needs verified email and fresh verification. The setup secret is
returned once. A pending seed expires in five minutes and is discarded on
cancellation, five bad proofs, email change, recovery or a new setup.
The current method stays valid until the replacement is confirmed.
Run the existing identity prune command to delete expired setup rows.

### Account passkeys

Migration `0014_passkeys` gives each credential a private management UUID
and label. Older credentials start as **Passkey** without invented dates.
Successful sign-in or reauthentication updates the last-use time.

The account menu’s **Security** page uses `/api/accounts/me/passkeys`.
Its list contains labels, management IDs and available dates. WebAuthn
registration options exclude credentials already registered to the account.
Registration requires a one-use challenge bound to the same account and
session, a discoverable credential and user verification. Adding, renaming
and revoking passkeys require recent verification with either full method. Revocation and the
last-passkey check share the account lock. A verified email alone cannot
replace a passkey. Revoking a passkey leaves active sessions intact.
Operator recovery still replaces every passkey and revokes all sessions.

### Private profile email

Migration `0012_profile_email` starts every existing account without an email.
Past recovery notices are never proof of ownership. Passkey sign-in works
without email and during mail outages. Keep verification optional until every
owner has a working mailbox or an independently verified recovery path. Check
delivery, outstanding accounts and support procedures before any enforcement.

#### Email verification key and rollout

Before enabling verification in staging or production, generate a dedicated
secret with `openssl rand -hex 32` and supply it as `EMAIL_VERIFICATION_KEY`
through the secret store. Use the same key on every API worker. The minimum
length is 32 characters. Missing keys disable email verification in those
environments without blocking passkey sign-in. Development and tests use a
random process-local key when unset. Configure a shared key if using multiple
workers or keeping codes valid across restarts.

Apply migration `0013_email_attempts` and roll out the API and frontend
together. The confirmation endpoint now accepts an eight-digit string,
including leading zeros. Refresh old tabs and request a new code after
upgrading from long tokens or rotating the key. Verified addresses and
invitation, setup and recovery tokens are unaffected.

#### Editing profile emails

Edit the typed React Email components in `frontend/emails/account.tsx`.
From `frontend/`, run `pnpm generate:emails` and commit the HTML and text
files in `backend/app/modules/authn/templates/` with the source change.
Run `pnpm check:emails` to check for stale output, as CI does. Open a generated
HTML file in a browser to preview its layout.

The Python package includes these files. Only the build tools need Node.
Keep `{{verification_code}}` in text content, outside attributes and links.
Python substitutes the actual code just before delivery and escapes it in
HTML. SMTP includes both alternatives. The local terminal uses plain text.

#### Local terminal delivery

From `backend/`, run the API in a private interactive terminal on Linux, WSL
or macOS. No SMTP settings are needed.

```sh
ENVIRONMENT=development EMAIL_BACKEND=console uv run fastapi dev
```

Sign in, open **My profile → Add email**, enter a test address such as
`tester@example.org` and paste the code from the API terminal. No email
leaves the process. To inspect an address change notice, run
`ENVIRONMENT=development EMAIL_BACKEND=console uv run python -m app.operator deliver-email-changes`
against the same local database. This consumes queued notices, so use a
development database only.

You can also set both variables in `backend/.env` and restart the API.
Console delivery writes to `/dev/tty` directly. Avoid recorded or shared
terminals. Without a controlling terminal, delivery fails without printing
to logs or falling back to SMTP. Test, staging and production configurations
reject console delivery.

#### SMTP delivery

`EMAIL_BACKEND=smtp` is the default. Set `SMTP_HOST`, `SMTP_PORT` (default 587), `SMTP_USERNAME`, `SMTP_PASSWORD`
and an authorized `SMTP_SENDER` on the API and notification worker. Supply
credentials through the deployment secret store. The relay must support
authenticated SMTP after STARTTLS with a trusted certificate. Missing settings
or a relay rejection leave existing addresses and pending codes intact.
Test delivery to a controlled mailbox before enabling the feature for users.
Schedule the following command regularly with the same database and SMTP
configuration. It sends up to 100 queued changes to previous addresses per
run. Monitor nonzero exits and retry after correcting transport failures.
Keep the separate sendmail job below for passkey notices.

```sh
uv run python -m app.operator deliver-email-changes
```

After passkey sign-in, choose **My profile** and **Add email** or **Change
email**. Enter the latest eight-digit code within 10 minutes. You can paste
both groups together with or without the space. Five incorrect submissions
lock that code. Choose **Resend code** for a fresh attempt limit.
Both sending and confirming require a passkey check within five minutes.
Each code works once. A successful resend replaces the previous code. Requests are limited to
three per account and five per destination in fixed five-minute windows.
Only an HMAC-SHA256 digest bound to the account, address and purpose is
stored for verification. Keep messages, codes, keys and credentials out of logs.

Email validation trims surrounding whitespace, normalizes Unicode and
lowercases the domain. The local part retains case, dots and plus tags.
Only verified addresses are unique. A pending claim reserves nothing and
the old address remains current until confirmation. A competing claim
cannot merge accounts or displace an existing owner. Addresses stay out
of workspace membership lists and session summaries.

### Guided account recovery

Apply migration `0020_guided_recovery`. At `/recover`, try another sign-in
method first. Otherwise request a link to the current verified mailbox.
The configured email backend sends a 15-minute link only for an active
account with remaining codes. Keep the link private. Opening it does
nothing to the account. Submit one unused code to consume both proofs
and authorize passkey replacement for 15 minutes. A new code generation
invalidates unredeemed links. Changing the address invalidates both links
and outstanding grants.

Recovery never creates a session. Canceling a device prompt preserves
existing sign-in methods. Retry on the same page while the grant is valid.
After leaving, use a fresh link and another code or seek operator help.
Both recovery paths queue a replacement notice for `deliver-notices`.

### Operator recovery and suspension

Before enrollment, establish an independently trusted contact or identity
record for the account owner. Record the stable account ID from the protected
session response or the owner's workspace membership view through the API. For
recovery, use that existing record to verify the requester out of band. An
email request or contact supplied during recovery is insufficient. Verify the
notification address against the existing record before issuing the token.
If the account has a verified profile email, the supplied address must also
match that current address. A pending address is ineligible. Confirmation
revokes any outstanding recovery grant, including one issued before the
first verification. Owners without a verified email retain the independent
operator procedure. A mailbox alone never authorizes recovery.

```sh
uv run python -m app.operator recover ACCOUNT_ID --verified-address OWNER_ADDRESS
uv run python -m app.operator deactivate ACCOUNT_ID
uv run python -m app.operator restore ACCOUNT_ID
```

Issue recovery immediately after verification and deliver the token through
the verified channel. Direct the owner to **Can’t use your passkey?** on the
sign-in page. Choose **Use an operator token** and paste the token into
**Recovery token** and choose **Create replacement passkey**. Complete the
device prompt within 15 minutes of issuance. Opening the page does not
restart the time limit. If the token expires, repeat verification before
issuing a new one.

Successful replacement revokes previous passkeys, any password and paired
authenticator, old recovery codes and all sessions. Save the new recovery
codes before continuing. If delivery of the response is interrupted, try
the new passkey and regenerate codes in Security after signing in.
On **Passkey replaced**, choose **Sign in with a passkey**. If the sign-in
prompt is canceled, retry sign-in with the new passkey.

The operator must revalidate identity before restoring a deactivated account.
Restoration preserves workspace membership and requires a new sign-in.

Schedule these commands on a trusted host using the same database configuration.
Use a working local `sendmail`-compatible mail transport and an authorized
sender address. Verify actual delivery before real enrollment. Recovery
notifications are queued in the same transaction as credential replacement
and stay queued if delivery to the local mail transport fails.

```sh
uv run python -m app.operator deliver-notices --from-address SENDER_ADDRESS
uv run python -m app.operator prune
```

Run notification delivery regularly and prune expired identity records daily.
Access and recovery expiry are enforced during requests, independent of cleanup.
Browser sessions expire after 30 minutes idle or 12 hours total. Workspace
role administration requires fresh verification within the last five
minutes. Logout revokes the current session on the server.

`GET /api/accounts/me/sessions` lists active sessions for the current account.
New sign-ins store only a coarse browser and platform label from the user agent.
Existing sessions default to `Browser` after migration `0015_sessions`.
`POST /api/accounts/me/sessions/{identifier}/revoke` and
`POST /api/accounts/me/sessions/revoke-others` require the expected account
and current management IDs and verification within five minutes. Both keep
the current session. A signed-out device loses access on its next protected
request. Session revocation leaves registered passkeys intact.

### Identity failures

Private routes use `IdentityRoute` for no-store responses. Browser and database
providers declare configuration and transaction failures with `@raises`.
Only unsafe methods include the origin check.
The shared handler returns `authentication_required` (401) for missing or
expired sessions. A 403 distinguishes `fresh_authentication_required` (verify
again), `permission_denied` and `request_origin_rejected`. Only the first
calls for another passkey check. Invalid proofs and grants share
`authentication_failed` (400). Missing and inaccessible workspaces share
`workspace_resource_not_found` (404). Never include credential data in
exception context, responses or event diagnostics.

### Workspace access

For an existing workspace, inject the appropriate operation from
`app.modules.workspaces.dependencies`. For example, an endpoint accepting
`op: EditContent` can pass `op` to a repository that scopes its write by
`op.access.workspace_id` and the resource ID. Use `op.db` for all queries.
The dependency owns session refresh, permission checks and transaction
completion before the response is sent. Never reuse the operation across requests.

Owners, Editors and Viewers can read content. Owners and Editors can edit
it. Only Owners can list or manage members. Managing members includes
invitation changes and requires recent verification. Writes lock the
workspace before reading the current role and hold that lock through commit.
Creating a workspace and redeeming a grant use their own signed-in
transactions because membership does not yet exist.

For PATCH and DELETE on `/api/workspaces/{workspace_id}/members/{member_id}`,
send the role reviewed by the Owner in the optional `expected_role` query
parameter. A mismatch under the workspace lock returns 409 with
`identity_conflict`. Refresh the roster and review the change again.
Clients that omit this parameter retain the previous behavior. The API
always rejects removal or demotion of the last Owner with `last_owner_required`.

### Product explorer

Product creation accepts an optional `background` of `mountains` (default),
`coast`, `dunes` or `blank`. A tree change with `kind` set to `background`
and the chosen `background` changes the shared preference.

Append `/tree` to a product URL. GET returns the structure once per item with
explicit release IDs. POST requires edit access and accepts one change as
described in OpenAPI. Create a release, epic, feature or PBI, include an
existing branch with `plan_epic` or `plan_feature`, or set the product icon.
Use a null release ID for unscheduled work. Including a feature adds its
parent epic to the scope. Including an epic alone leaves its children out.
A draft requires a feature. The write and any new memberships commit together.

Use `PUT /api/workspaces/{workspace_id}/products/{product_id}/tree/pbis/{pbi_id}/release`
with `expected_release_id` and `release_id`. Each field accepts a release UUID
or null for Unscheduled. The destination must belong to the same product.
The operation returns 204 when the assignment changes or already matches.
A different current assignment returns 409 with `assignment_changed`.
Refresh the plan before retrying. Moving work includes the feature and epic
in the destination and preserves explicit scope in the previous release.

### Backlog order

The tree response includes a numeric `priority` on each PBI. Larger values
come first in the product backlog. The explorer retains its name order.
New PBIs start at the top. An Owner or Editor can send
`PUT /api/workspaces/{workspace_id}/products/{product_id}/tree/backlog`
with `item` and `neighbor`, each containing the observed `id`, `priority`
and `release_id` (nullable). The server swaps their saved priorities under
the product lock and returns 204. A stale priority or release returns 409
with `backlog_changed`. Refresh the tree before trying again.

### Draft specifications

The tree includes task IDs, titles and parent PBI IDs. Read the full draft
with `GET /api/workspaces/{workspace_id}/products/{product_id}/tree/pbis/{pbi_id}/specification`.
An Owner or Editor can send a PUT to the same path with the observed `revision`
and one of the following edits.

- `kind: specification` saves goal, scope, rules, examples, questions and the
  ordered criteria. Preserve existing IDs and append new criteria with null IDs.
- `kind: task` saves a name, intended change, limits and criterion IDs. Use a
  null task ID to create a task or the existing ID to edit one.

A successful edit returns the complete new draft. The product lock serializes
revision checks with writes. Stale revisions and mismatched references return
409 with `specification_changed`. Refresh before retrying. These endpoints
only edit draft content and never grant execution rights.

### Sprint planning

Each entry in the tree response's `sprints` array contains an ID, a name and
`pbi_ids`. An Owner or Editor can POST a `name` to
`/api/workspaces/{workspace_id}/products/{product_id}/tree/sprints`.
Names are unique within the product after trimming and ignoring case.
A duplicate returns 409 with `sprint_name_taken`.

Send `sprint_id` and an `included` boolean to
`PUT /api/workspaces/{workspace_id}/products/{product_id}/tree/pbis/{pbi_id}/sprint`.
Repeat additions or removals return 204. A PBI in a different sprint returns
409 with `sprint_conflict`. Membership survives release changes and backlog reordering.

To move work, send the reviewed `source_id` and a distinct `destination_id`
to `PUT /api/workspaces/{workspace_id}/products/{product_id}/tree/pbis/{pbi_id}/sprint/transfer`.
The product lock covers both the membership check and the update. A replay
already at the destination succeeds with 204. Missing or unexpected membership
returns 409. Both plans must belong to this product. The same estimate rule
applies as for a new addition.

### Pull request creation intents

Migration `0042_pull_request_intents` records a developer's explicit authorization
for a proposal originating from one existing branch link. The immutable snapshot
includes the work item, relationship, repository ID, exact head ref and reviewed
SHA, base ref, title, body, account and authorization revisions. The request ID
is idempotent for identical proposals; a different pending request for the same
repository, head and base conflicts. Different bases are separate targets.

POST a proposal with `authorize: true` to the work item's
`/pull-request/intents` path. POST to `/{intent_id}/preflight` under that path
to recheck the association, current access, repository and both refs. `ready`
is a point-in-time preview, not a guarantee or provider write. Missing ref
reads are `unverified`; a changed head, link or selected repository makes the
intent `stale`. POST to `/{intent_id}/cancel` to cancel it. Only the author can
access the proposal, and developer permission is checked again. No endpoint
creates or reconciles a pull request. The production branch provider remains
unconfigured, so these endpoints report provider unavailability until an
independently reviewed adapter is supplied. Manual PR lookup is unchanged.
Downgrading the migration is refused while intents exist.

### Confirming pull request intents

Migration `0043_pull_request_operations` records one permanent claim per intent
before attempting a provider request. A developer explicitly confirms the saved
intent using `POST /pull-request/intents/{intent_id}/confirm` with
`{"confirm": true}`. The service rechecks the frozen association, grant and
refs immediately before its single attempt. A repeated confirmation returns
the existing operation and never sends another create request.

The author can GET `/pull-request/intents/{intent_id}` under the work item to
read the saved proposal and operation without contacting the provider. The
`creation_available` flag reports whether a writer is configured; it does not
grant permission or guarantee the request will succeed. The browser retains
only the account- and work-scoped proposal reference and confirmation marker in
local storage for recovery. Clearing that storage removes automatic recovery on
that browser; the stored reference is shown in the panel.

A verified response saves the exact provider ID and number before associating
only the originating work and relationship. `created` means that association
was saved; `unknown` means the outcome requires investigation, including when a
response or local commit was lost. `conflict` retains any received provider
identity without linking when the returned target or a subsequent check differs.
A failed preflight after the claim is `blocked`. Other failures can remain
`unknown` even when no request was sent. An unknown or conflicting request
cannot be canceled or replaced by another request for the same repository, head
and base. For explicit recovery, the author can POST a chosen PR number with
`{"confirm": true, "number": 123}` to `/{intent_id}/reconcile`. The selected
PR must currently match the exact repository, head SHA and base. `reconciled`
records an explicit association, not proof that the request created that PR.

[GitHub's pull request API](https://docs.github.com/en/rest/pulls/pulls?apiVersion=2022-11-28#create-a-pull-request)
requires pull request write permission and does not accept an expected head SHA:
a branch can move after
the final check. Returned data and the current head are checked again, and a
mismatch is never automatically linked. No production writer or write-permission
resolver is configured. Review secure account-bound credentials, write access,
revocation and this race before enabling the adapter. No merge or workflow action
is performed. Downgrade refuses to discard operation records.
