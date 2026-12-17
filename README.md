# product-tree

Run `task --list` from the repository root to see repository and module tasks.
Module tasks are namespaced, for example `task backend:test` and
`task frontend:check`. Root tasks handle operations spanning modules, such as
`task app-up` and `task check`.

`task app-start` is an alias for `task app-up`. Run `task restart` to stop
the application and start it again. From the checkout that owns `main`,
`task sync` switches to `main`, fetches and prunes remote references from
`origin`, pulls `origin main` and then runs `task restart`. If a step fails,
the remaining steps are skipped.

The Compose project defaults to `docker`, preserving existing containers and
the `docker_postgres-data` volume. Set `COMPOSE_PROJECT_NAME` or pass `-p` to
Docker Compose to use a different project.

## Check local startup and database recovery

Run `task app-up`, then `docker compose ps -a`. PostgreSQL must become healthy
before the API starts. The API applies migrations before serving requests.
Once `/api/ready` succeeds, the frontend can fetch `/openapi.json` to generate
its client. Use `task app-logs` for backend and frontend startup errors and
`docker compose logs postgres` for database failures.

Open [Product Tree](http://localhost:5173) to set up the first workspace.
The local wizard starts automatically on an empty database. For deployment
secrets, expiry and recovery see [First account](backend/README.md#first-account).

Check the running API directly with `curl -i http://localhost:8000/api/ready`
and `curl -i http://localhost:8000/api/live`. Readiness checks PostgreSQL
within one second by default. The Compose probe allows two seconds for HTTP and three
seconds for the whole command. Liveness only checks the API process.

To verify recovery on a disposable stack with no other database users, follow these steps.

1. Wait for a healthy backend and run `task postgres-stop`. Readiness should
   return 503 while liveness and `/openapi.json` still return 200.
2. Check `docker compose ps -a` after 15 consecutive failed probes. The backend
   should be unhealthy. The two-second interval starts after each probe, so
   detection can take longer than 30 seconds.
3. Run `task postgres-up`. Readiness should return 200 and the next successful
   probe should restore healthy status without restarting the API.

If the backend exited during startup, inspect the logs and resolve the database
or [migration failure](backend/README.md#recover-from-a-failed-upgrade) before
running `task app-up` again.

## Local specification questions

On Linux or WSL, start LM Studio on `127.0.0.1:1234`. Set `AGENTS=true` in
the repository root `.env` to enable questions whenever you run `task app-up`,
`task restart` or either telemetry variant. Use `task app-up-ai-telemetry`
for Grafana and OpenLIT. Open a PBI at [localhost:5173](http://localhost:5173)
and select **Ask about this specification**.

The default is off. A shell variable overrides `.env`, and an explicit task
argument takes precedence over both. For example, `task restart AGENTS=false`
disables the relay for that run without editing `.env`.

The optional [private relay](backend/README.md#in-the-browser) lets the Docker
API reach the host model through a Unix socket. Leave LM Studio's network
sharing off. Run `task app-stop` to stop the relay along with the app.

## Local Grafana

Run `task grafana-up` from the repository root and open
[Grafana](http://127.0.0.1:3000). The task waits for the LGTM image's health
check. Use `task grafana-logs` to follow startup and `task grafana-stop` to
stop the stack. The separate `product-tree-grafana` Compose project retains
its named data volume across stops and starts independently of the app
and PostgreSQL. Stop it separately when finished to free memory.

This development image allows local anonymous access. Keep the published
ports on loopback and use synthetic or sanitized data. Host processes can
send OTLP over gRPC to `127.0.0.1:4317` or HTTP to `http://127.0.0.1:4318`.
These addresses are local to the host. A container has its own loopback.

Check `curl -fsS http://127.0.0.1:3000/api/health` and open Explore to
select Loki, Prometheus or Tempo. Starting Grafana alone does not collect
application logs or PostgreSQL metrics. Use `task app-up-telemetry` to
start Grafana and the application with [HTTP telemetry](backend/README.md#local-http-telemetry).
Use `task app-up` to return to the default application configuration.
The [HTTP requests](http://127.0.0.1:3000/d/product-tree-http) and
[Database](http://127.0.0.1:3000/d/product-tree-database) dashboards are
provisioned from `observability/dashboards/`. The API exports SQLAlchemy
measurements alongside HTTP telemetry. The lower database panels need the
optional statistics collector below.

### Local agent tracing

Run `task app-up-ai-telemetry` to start the application, Grafana and
[OpenLIT](http://127.0.0.1:3001). The first build uses Docker Compose with
BuildKit to download checksum-pinned ClickHouse setup files from the
[OpenLIT release](https://github.com/openlit/openlit/tree/openlit-2.2.0/assets).
Allow a few minutes for database initialization. OpenLIT uses its own volumes
and database. Its UI and OTLP/HTTP port (5318) bind to loopback. Optional
NATS real-time findings are disabled.

Run `task backend:sync` once, then `task openlit-smoke` to send a synthetic
agent run from the host without an API key. Look for its printed trace ID
in Grafana Explore (Tempo) and the OpenLIT trace list after a few seconds.
The command sends spans only. Check both receivers to confirm delivery.
See [agent tracing](backend/README.md#local-agent-tracing) for callback setup.

Use `task openlit-status` or `task openlit-logs` to diagnose startup.
Run `task app-up-telemetry` followed by `task openlit-stop` to return to
Grafana alone and retain OpenLIT data.

#### Bootstrap a local OpenLIT login

Start `task openlit-up`. In the repository root, add `OPENLIT_EMAIL` and
`OPENLIT_PASSWORD` to the Git-ignored `.env` file using [.env.example](.env.example).
Use a private file (`chmod 600 .env`) and single quotes around literal values,
especially passwords containing `$` or `#`. Use a unique, single-line password
with at least eight characters including uppercase, lowercase and a digit.
The task limits bcrypt input to 72 bytes. Shell variables with these names
take precedence over the file.

Run `task openlit-bootstrap` and [sign in](http://127.0.0.1:3001/login).
This explicit task uses OpenLIT's registration flow. A new email creates
a separate account with normal onboarding and invitation handling.
For existing traces, invite the email to the existing organization and
project using OpenLIT's access settings. Registration grants no extra roles.

Existing accounts, including the seeded login, keep their credentials.
Changing the password in `.env` and rerunning the task does not rotate it.
Use [Settings → Profile](http://127.0.0.1:3001/settings/profile) to change
a password. Store it in your password manager and remove the bootstrap
values after registration. Accounts persist in the `openlit-data` volume
across restarts and container replacements.

### Local PostgreSQL monitoring

Run `task app-up-telemetry` first. Use a dedicated, single-line password
stored in your local password manager. From Bash in the repository root,
set it without putting it into shell history.

```bash
read -rsp 'Local metrics password: ' PRODUCT_TREE_METRICS_PASSWORD
export PRODUCT_TREE_METRICS_PASSWORD
task postgres-monitor-create
task postgres-metrics-up
unset PRODUCT_TREE_METRICS_PASSWORD
```

Run `postgres-monitor-create` once per local database volume. It uses
the existing PostgreSQL container's administrative session and refuses to
replace an existing role. Subsequent starts need the same password and only
`task postgres-metrics-up`. To stop collection, run
`task postgres-metrics-stop` separately from `task app-stop`.
Stopping the collector leaves the login in the database.

The collector receives its own Compose secret and uses one connection as
`product_tree_metrics`. It reads aggregate public PostgreSQL statistics.
Setup grants no role memberships, application table privileges or
`pg_monitor`. Normal PUBLIC permissions still apply. The session defaults
to read-only with a 1.5 second statement timeout. Use this setup only for
the local Compose database. Never reuse the application password.

### Verify and interpret the dashboards

1. Run `curl -i http://127.0.0.1:8000/api/ready` and copy the response's
   `X-Request-ID`. Allow a few seconds for export. In HTTP requests, paste
   the ID into Request ID and copy the event's `correlation.trace_id`
   into the Tempo trace ID search in Explore. Expect the server span with
   `postgresql.acquire` and `postgresql.query` children. The traffic selector
   separates readiness and liveness probes from other requests in the charts.
2. On Database, compare pool utilization and acquisition p95 with statement
   p95. Acquisition includes queueing, connection setup and pre-ping. A
   timeout means the pool deadline expired. Cancellation can mean the
   request deadline expired first. Execution measures cursor calls and
   excludes fetching deferred results. Histograms use seconds and two-minute
   rates. Allow multiple samples for rates to appear.
3. PostgreSQL reachability reports a successful statistics read as 1 and
   connection or query failure as 0. Check the monitoring credentials if
   the API is healthy but the collector reports 0. Missing samples can
   indicate a stopped collector. Five-second polling can miss short spikes.
   Sessions and transactions include monitoring traffic. Lock waits count
   ungranted locks cluster-wide. Deadlocks are per database.
4. Run `task backend:test-integration` to exercise a one-slot pool timeout,
   recovery and a classified constraint failure against disposable PostgreSQL
   with a test OTLP receiver. To test interruption manually, use only a
   disposable Compose project. Stop its PostgreSQL container for at least 15
   seconds and observe readiness 503 and reachability 0. Restart PostgreSQL
   and verify both recover. A connection failure can leave just the
   acquisition span because no statement ran.

## Local quality tools

Run `task install-quality-tools` to install the backend and frontend
development dependencies before running checks. Generate the frontend API
client with `task frontend:check` before running frontend hooks. Install the
Git hook once with `uv run --project backend --no-sync pre-commit install`.
It runs frontend lint, formatting and type checks when existing frontend files
are staged, alongside the configured backend checks. Run
`uv run --project backend pre-commit run --all-files` to execute the configured
Python and frontend checks manually.
`task check` runs both module checks. `task frontend:check` generates the
frontend client from a locally exported backend schema and requires backend
dependencies, but not a running backend server. Production builds remain in CI.

## Repository automation

- **Source complexity** fails when Python, TypeScript, or TSX exceeds the
  cyclomatic complexity limit of 12. The same limit applies to cognitive
  complexity in TypeScript and TSX. Pull requests use the policy on the base
  branch, so PR comparisons start after the initial policy lands on `main`.
- **Upkeep inventory** runs weekly and on demand. Download its Actions artifact
  for dependency and reusable-workflow inventory. A partial result points to
  diagnostics in the JSON report.
- **Rolling Release** can preview a release from `main` via **Run workflow**
  with an empty `retry-pr`. The initial baseline includes the frontend and
  backend initialization PRs. A release proposal updates the changelog,
  release metadata, `frontend/package.json`, `backend/pyproject.toml` and the
  local project version in `backend/uv.lock`. The `versionDirectories` setting
  in [the release configuration](.rolling-release/config.json) selects the
  frontend and backend projects. Both use the same release version.

Before enabling release writes, install the Rolling Release Log GitHub App
with contents and pull request write access. Set the Actions secret
`ROLLING_RELEASE_PRIVATE_KEY`. Protect `main`, reserve writes to `release/next` for
the App and verify the preview. Set the Actions variable
`RELEASE_LOG_WRITE_ENABLED=true` to enable automatic proposals and publication
after a release PR is merged. Publication
produces a Git tag and a GitHub Release. Use Conventional Commit PR titles
to communicate the intended version bump.
