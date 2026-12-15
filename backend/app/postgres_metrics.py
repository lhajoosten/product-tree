"""Stable Compose entry point for the standalone PostgreSQL collector."""

from app.platform.observability.postgres_metrics import main

if __name__ == "__main__":
    main()
