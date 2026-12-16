#!/bin/sh
set -eu

# Match the bind mount owner for SDK, route tree and atomic skeleton writes.
uid=$(stat -c %u src)
gid=$(stat -c %g src)
# Vite and TanStack create caches in these image directories.
chown "$uid:$gid" /app /app/node_modules
export HOME=/tmp
exec setpriv --reuid="$uid" --regid="$gid" --clear-groups \
    sh -ec 'pnpm generate:api && exec pnpm dev --host 0.0.0.0 --strictPort'
