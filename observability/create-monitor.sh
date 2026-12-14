#!/usr/bin/env bash
set -euo pipefail

# Refuse to take over an existing role. psql encrypts the password client-side.
: "${PRODUCT_TREE_METRICS_PASSWORD:?Set a dedicated local metrics password}"
if [[ "$PRODUCT_TREE_METRICS_PASSWORD" == *$'\n'* || "$PRODUCT_TREE_METRICS_PASSWORD" == *$'\r'* ]]; then
  echo 'Use a single-line password.' >&2
  exit 1
fi
printf '%s\n%s\n' "$PRODUCT_TREE_METRICS_PASSWORD" "$PRODUCT_TREE_METRICS_PASSWORD" |
  docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -1 \
    -U product_tree -d product_tree \
    -c 'CREATE ROLE product_tree_metrics LOGIN NOINHERIT CONNECTION LIMIT 1' \
    -c 'ALTER ROLE product_tree_metrics SET default_transaction_read_only = on' \
    -c 'ALTER ROLE product_tree_metrics SET statement_timeout = 1500' \
    -c '\password product_tree_metrics'
