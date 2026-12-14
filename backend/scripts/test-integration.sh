#!/usr/bin/env bash
set -euo pipefail

# Docker chooses a free loopback port and owns the anonymous data volume.
container=$(docker run --detach --rm --publish 127.0.0.1::5432 \
    --env POSTGRES_USER=test_runner --env POSTGRES_PASSWORD=test_only \
    --env POSTGRES_DB=product_tree_test postgres:18)
trap 'docker rm --force --volumes "$container" >/dev/null' EXIT

# The temporary server used by the image during initialization only accepts sockets.
for attempt in {1..30}; do
    if docker exec "$container" pg_isready -q -h 127.0.0.1 -U test_runner -d product_tree_test; then
        address=$(docker port "$container" 5432/tcp)
        export ENVIRONMENT=test DEBUG=false
        export DATABASE_URL="postgresql+psycopg://test_runner:test_only@$address/product_tree_test"
        uv run --no-sync alembic upgrade head
        uv run --no-sync alembic current --check-heads
        uv run --no-sync alembic check
        TEST_POSTGRES_CONTAINER="$container" uv run --no-sync pytest -m integration tests/integration
        exit 0
    fi
    sleep 1
done

echo "Disposable PostgreSQL did not become ready" >&2
exit 1
