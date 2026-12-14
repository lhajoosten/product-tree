# product-tree

Run `task --list` from the repository root to see repository and module tasks.
Module tasks are namespaced, for example `task backend:test` and
`task frontend:check`. Root tasks handle operations spanning modules, such as
`task app-up` and `task check`.

The Compose project defaults to `docker`, preserving existing containers and
the `docker_postgres-data` volume. Set `COMPOSE_PROJECT_NAME` or pass `-p` to
Docker Compose to use a different project.

## Check local startup and database recovery

Run `task app-up`, then `docker compose ps -a`. PostgreSQL must become healthy
before the API starts. The API applies migrations before serving requests.
Once `/api/ready` succeeds, the frontend can fetch `/openapi.json` to generate
its client. Use `task app-logs` for backend and frontend startup errors and
`docker compose logs postgres` for database failures.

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
Database instrumentation and dashboards are tracked in [#51](https://github.com/lhajoosten/product-tree/issues/51).

## Local quality tools

Run `task install-quality-tools` to install the backend and frontend
development dependencies before running checks. Run
`uv run --project backend pre-commit run --all-files` to execute the configured
Python and frontend lint/format checks.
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
  backend initialization PRs. A release proposal manages the repository
  changelog and release metadata. The provider discovers version files from
  repository-root manifests or workspaces, so the standalone manifests and
  lockfiles under `frontend/` and `backend/` need separate version management.

Before enabling release writes, install the Rolling Release Log GitHub App
with contents and pull request write access. Set the Actions secret
`ROLLING_RELEASE_PRIVATE_KEY`. Protect `main`, reserve writes to `release/next` for
the App and verify the preview. Set the Actions variable
`RELEASE_LOG_WRITE_ENABLED=true` to enable automatic proposals and publication
after a release PR is merged. Publication
produces a Git tag and a GitHub Release. Use Conventional Commit PR titles
to communicate the intended version bump.
