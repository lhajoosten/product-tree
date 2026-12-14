# Backend

The application package lives in `app/`. With Python 3.14 and `uv` installed,
start the development server from this directory:

```bash
uv run fastapi dev
```

To run the backend in the background with Docker Compose and Task, from the
repository root:

```bash
task docker:backend:up
```

The API is available at http://localhost:8000/api/ and its documentation at
http://localhost:8000/docs. Use `task docker:backend:logs` to follow its logs
and `task docker:backend:stop` to stop it. Press Ctrl+C to stop following logs
without stopping the container.

Docker keeps the backend running without tmux. If you want a persistent terminal
for logs, run `tmux new -s backend`, then `task docker:backend:logs`. Detach with
Ctrl+B, then D; reconnect with `tmux attach -t backend`.