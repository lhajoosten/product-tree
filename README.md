# product-tree

Run `task --list` from the repository root to see repository and module tasks.
Module tasks are namespaced, for example `task backend:test` and
`task frontend:check`. Root tasks handle operations spanning modules, such as
`task app-up` and `task check`.

The Compose project defaults to `docker`, preserving existing containers and
the `docker_postgres-data` volume. Set `COMPOSE_PROJECT_NAME` or pass `-p` to
Docker Compose to use a different project.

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
