# product-tree

Run `task --list` from the repository root to see available tasks. Backend tasks
are namespaced, for example `task backend:test` and `task docker:backend:up`.
Backend development tasks can also be run directly from `backend/`, for
example `task test`. A frontend Taskfile can be included when it is available.

## Local quality tools

Run `task install-quality-tools` to install the backend and frontend
development dependencies. Run `uv run --project backend pre-commit run
--all-files` to execute the configured Python and frontend lint/format checks.
Full tests and production builds remain in CI.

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
`RELEASE_APP_PRIVATE_KEY`. Protect `main`, reserve writes to `release/next` for
the App and verify the preview. Set the Actions variable
`RELEASE_LOG_WRITE_ENABLED=true` to enable automatic proposals and publication
after a release PR is merged. Publication
produces a Git tag and a GitHub Release. Use Conventional Commit PR titles
to communicate the intended version bump.
