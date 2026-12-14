# Backend

To start FastAPI and PostgreSQL together with Docker Compose and Task, run this
from the repository root:

```bash
task docker:backend:up
```

The API health check is at http://localhost:8000/api/ and its documentation is
at http://localhost:8000/docs. Use `task docker:backend:logs` to follow the
backend logs and `task docker:backend:stop` to stop the backend. Press Ctrl+C to
stop following logs without stopping the container.

## Run FastAPI on the host

Start only PostgreSQL from the repository root:

```bash
task docker:postgres:up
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

Use `task docker:postgres:stop` to stop PostgreSQL. The `postgres-data` volume
keeps the database between container restarts and recreations.

## SQLAlchemy

Database-backed synchronous routes can inject `Depends(get_session)` from
`app.core.database`. The dependency closes the session at the end of the
request. Routes or services must commit writes explicitly. ORM models can
inherit from `Base` in the same module. The initial database has no application
tables.

## Follow logs in tmux

Run `tmux new -s backend`, then `task docker:backend:logs`. Detach with Ctrl+B,
then D. Reconnect with `tmux attach -t backend`.
