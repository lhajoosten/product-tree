#!/usr/bin/env bash
set -euo pipefail

image=postgres:18
# Hosted runners can fail Docker Hub authentication even for public images.
if [[ ${GITHUB_ACTIONS:-} == true ]] && ! docker pull --quiet "$image"; then
    echo "Docker Hub pull failed. Trying the Docker Official Image on Amazon ECR Public." >&2
    image="public.ecr.aws/docker/library/$image"
    docker pull --quiet "$image"
fi

# Docker chooses a free loopback port and owns the anonymous data volume.
container=$(docker run --detach --rm --publish 127.0.0.1::5432 \
    --env POSTGRES_USER=test_runner --env POSTGRES_PASSWORD=test_only \
    --env POSTGRES_DB=product_tree_test "$image")
trap 'docker rm --force --volumes "$container" >/dev/null' EXIT

# The temporary server used by the image during initialization only accepts sockets.
for attempt in {1..30}; do
    if docker exec "$container" pg_isready -q -h 127.0.0.1 -U test_runner -d product_tree_test; then
        address=$(docker port "$container" 5432/tcp)
        export ENVIRONMENT=test DEBUG=false EMAIL_BACKEND=smtp INSTALLATION_SECRET=""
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
