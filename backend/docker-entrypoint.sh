#!/bin/sh
set -eu

echo "[entrypoint] running prisma generate (idempotent)..."
if command -v npx >/dev/null 2>&1; then
  npx prisma generate || echo "[entrypoint] prisma generate failed or no client to generate; continuing"
else
  echo "[entrypoint] ERROR: npx not found; cannot verify Prisma client or run migrations." >&2
  exit 1
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "[entrypoint] ERROR: DATABASE_URL is not set; aborting startup." >&2
  exit 1
fi

echo "[entrypoint] applying pending prisma migrations (prisma migrate deploy)..."
RETRIES=5
MIGRATED=0
while [ "$RETRIES" -gt 0 ]; do
  if npx prisma migrate deploy; then
    MIGRATED=1
    break
  fi
  RETRIES=$((RETRIES - 1))
  echo "[entrypoint] migrate deploy failed, retrying in 5s... ($RETRIES retries left)"
  sleep 5
done

if [ "$MIGRATED" -ne 1 ]; then
  echo "[entrypoint] ERROR: prisma migrate deploy failed after retries; aborting startup." >&2
  exit 1
fi

echo "[entrypoint] exec: $*"
exec "$@"
