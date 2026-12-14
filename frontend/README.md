# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

## Docker development

From the repository root, run `task docker:frontend:up` to build and start the
frontend and backend in the background. Open http://localhost:5173. Requests to
`/api` are proxied to the backend container.

Use `task docker:frontend:logs` to follow logs and `task docker:frontend:stop`
to stop the frontend. The backend remains running; stop it with
`task docker:backend:stop`. Re-run `task docker:frontend:up` after changing
frontend source files or dependencies so the image is rebuilt.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## Generate the API client

Start the backend, then run `pnpm generate:api` from the frontend directory
after installing dependencies. The command reads the FastAPI contract at
`http://127.0.0.1:8000/openapi.json` and generates a Fetch SDK and TypeScript
request, response, and model types in `src/api/generated/`. Git ignores that
directory. Rerun generation when the backend contract changes.

Set `OPENAPI_SCHEMA_URL` when generating against a backend at a different
address. Generated requests use same-origin `/api` routes through the Vite
proxy during development.

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `tsrs` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
