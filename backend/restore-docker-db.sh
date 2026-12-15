#!/usr/bin/env bash
# restore-docker-db.sh
#
# One-command restore of the ALMS PostgreSQL database into the Docker container
# (`alms-db`, user `alms`, db `alms`), followed by `npx prisma migrate deploy`.
#
# Features:
#   - starts the `db` compose service (`docker-compose.unified.yml`) if not running
#   - picks the newest valid dump (prefers `backend/dumps/alms-rds.dump` if `--rds`
#     is passed or if the newest `backend/backups/db-*.dump` is incomplete < 512 KB)
#   - validates the dump (`pg_restore -l`), restores with `pg_restore`, and verifies
#     table/row counts
#   - runs `npx prisma migrate deploy` (translating `@alms-db:` -> `@127.0.0.1:` for
#     host execution against `127.0.0.1:5432`)
#   - optionally falls back to `npx prisma migrate deploy && npx prisma db seed`
#     with `--seed-fallback` if dump restore fails
#
# Usage:
#   bash restore-docker-db.sh                            # auto-pick dump -> alms DB + migrate
#   bash restore-docker-db.sh --rds                      # restore backend/dumps/alms-rds.dump
#   bash restore-docker-db.sh -d backups/db-xxx.dump     # specific dump file
#   bash restore-docker-db.sh --wipe --seed-fallback     # wipe + restore, or migrate+seed if restore fails
#   bash restore-docker-db.sh --list                     # list available dumps and exit
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
COMPOSE_FILE="$REPO_ROOT/docker-compose.unified.yml"
BACKUP_DIR="$SCRIPT_DIR/backups"
DUMP_DIR="$SCRIPT_DIR/dumps"

CONTAINER="${CONTAINER:-alms-db}"
DB_USER="${DB_USER:-alms}"
DB_NAME="${DB_NAME:-alms}"
DUMP_FILE=""
PREFER_RDS=0
SEED_FALLBACK=0
WIPE=0
VERIFY=1
RUN_PRISMA=1
SKIP_START=0
YES=0
LIST=0

log()  { printf '\033[1;34m[restore]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[ OK ]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[WARN ]\033[0m %s\n' "$*"; }
err()  { printf '\033[1;31m[ERROR]\033[0m %s\n' "$*" >&2; }

usage() {
  awk 'NR==1{next} /^#/{sub(/^# ?/, ""); print; next} {exit}' "$0"
}

while [ $# -gt 0 ]; do
  case "$1" in
    -d|--dump)        DUMP_FILE="${2:-}"; shift 2 ;;
    --rds)            PREFER_RDS=1;       shift ;;
    --seed-fallback)  SEED_FALLBACK=1;    shift ;;
    -c|--container)   CONTAINER="${2:-}"; shift 2 ;;
    -u|--user)        DB_USER="${2:-}";   shift 2 ;;
    --dbname)         DB_NAME="${2:-}";   shift 2 ;;
    --wipe)           WIPE=1;             shift ;;
    --skip-start)     SKIP_START=1;       shift ;;
    --no-verify)      VERIFY=0;           shift ;;
    --no-prisma)      RUN_PRISMA=0;       shift ;;
    -y|--yes)         YES=1;              shift ;;
    -l|--list)        LIST=1;             shift ;;
    -h|--help)        usage; exit 0 ;;
    *) err "Unknown option: $1"; usage; exit 1 ;;
  esac
done

newest_dump_in() {
  find "$1" -maxdepth 1 -name '*.dump' -printf '%T@ %p\n' 2>/dev/null \
    | sort -rn | head -1 | cut -d' ' -f2-
}

resolve_dump_path() {
  local p="$1"
  case "$p" in
    /*) echo "$p" ;;
    *)  if [ -f "$SCRIPT_DIR/$p" ]; then echo "$SCRIPT_DIR/$p"; else echo "$p"; fi ;;
  esac
}

db_table_count() {
  docker exec "$CONTAINER" sh -c \
    'PGPASSWORD="${POSTGRES_PASSWORD:-}" psql -U "$1" -d "$2" -tAc "SELECT count(*) FROM pg_tables WHERE schemaname='\''public'\'';"' \
    _ "$DB_USER" "$DB_NAME" | tr -d ' \r'
}

psql_in() {
  docker exec "$CONTAINER" sh -c \
    'PGPASSWORD="${POSTGRES_PASSWORD:-}" psql -U "$1" -d "$2" "$@"' \
    _ "$DB_USER" "$DB_NAME" "$@"
}

resolve_host_database_url() {
  local raw=""
  for envfile in "$REPO_ROOT/.env.prod" "$SCRIPT_DIR/.env" "$REPO_ROOT/.env"; do
    if [ -f "$envfile" ]; then
      raw="$(grep -E '^DATABASE_URL=' "$envfile" | head -1 | sed 's/^DATABASE_URL=//' | tr -d '\r"' | tr -d "'")"
      [ -n "$raw" ] && break
    fi
  done
  if [ -n "$raw" ]; then
    printf '%s' "$raw" | sed -E 's/@alms-db:/@127.0.0.1:/'
  fi
}

run_prisma_deploy_and_status() {
  local host_url
  host_url="$(resolve_host_database_url)"
  if [ -z "$host_url" ]; then
    warn "Could not resolve DATABASE_URL from .env.prod / backend/.env; skipping host Prisma steps."
    return 1
  fi
  log "Running Prisma migrations (prisma migrate deploy)..."
  ( cd "$SCRIPT_DIR" && DATABASE_URL="$host_url" npx prisma migrate deploy )
  log "Checking Prisma migration status..."
  ( cd "$SCRIPT_DIR" && DATABASE_URL="$host_url" npx prisma migrate status 2>&1 | tail -8 )
}

run_prisma_seed() {
  local host_url
  host_url="$(resolve_host_database_url)"
  if [ -z "$host_url" ]; then
    err "Could not resolve DATABASE_URL for seeding."
    return 1
  fi
  log "Seeding database (npx prisma db seed)..."
  ( cd "$SCRIPT_DIR" && DATABASE_URL="$host_url" npx prisma db seed )
}

if [ "$LIST" = 1 ]; then
  echo "Available dumps:"
  for dir in "$BACKUP_DIR" "$DUMP_DIR"; do
    if [ -d "$dir" ] && ls "$dir"/*.dump >/dev/null 2>&1; then
      echo ""
      echo "  ${dir}"
      ls -lh "$dir"/*.dump 2>/dev/null | awk '{ printf "    %s  %s\n", $5, $9 }'
    fi
  done
  exit 0
fi

# ── 1. pick the dump ─────────────────────────────────────────────────────────
if [ -n "$DUMP_FILE" ]; then
  DUMP_FILE="$(resolve_dump_path "$DUMP_FILE")"
  [ -f "$DUMP_FILE" ] || { err "Dump file not found: $DUMP_FILE"; exit 1; }
elif [ "$PREFER_RDS" = 1 ] && [ -f "$DUMP_DIR/alms-rds.dump" ]; then
  DUMP_FILE="$DUMP_DIR/alms-rds.dump"
else
  DUMP_FILE="$(newest_dump_in "$BACKUP_DIR")"
  if [ -n "$DUMP_FILE" ]; then
    DUMP_BYTES="$(wc -c < "$DUMP_FILE" | tr -d ' ')"
    if [ "$DUMP_BYTES" -lt 524288 ] && [ -f "$DUMP_DIR/alms-rds.dump" ]; then
      warn "Newest backup ($DUMP_FILE, ${DUMP_BYTES} bytes) looks incomplete (< 512 KB); falling back to $DUMP_DIR/alms-rds.dump"
      DUMP_FILE="$DUMP_DIR/alms-rds.dump"
    fi
  fi
  if [ -z "$DUMP_FILE" ]; then
    DUMP_FILE="$(newest_dump_in "$DUMP_DIR")"
  fi
  if [ -z "$DUMP_FILE" ]; then
    if [ "$SEED_FALLBACK" = 1 ]; then
      warn "No dump found; --seed-fallback will initialize schema via migrate + seed."
    else
      err "No dumps found in $BACKUP_DIR or $DUMP_DIR. Pass -d <dump> or --seed-fallback."
      exit 1
    fi
  fi
fi
[ -n "$DUMP_FILE" ] && log "Using dump: $DUMP_FILE"

# ── 2. ensure the container is up ────────────────────────────────────────────
if [ "$SKIP_START" = 1 ]; then
  docker ps --format '{{.Names}}' | grep -Fqx "$CONTAINER" \
    || { err "Container '$CONTAINER' is not running (--skip-start was given)."; exit 1; }
else
  if ! docker ps --format '{{.Names}}' | grep -Fqx "$CONTAINER"; then
    log "Container '$CONTAINER' not running - starting 'db' service..."
    if docker compose version >/dev/null 2>&1; then
      ( cd "$REPO_ROOT" && docker compose -f "$COMPOSE_FILE" up -d db )
    elif command -v docker-compose >/dev/null 2>&1; then
      ( cd "$REPO_ROOT" && docker-compose -f "$COMPOSE_FILE" up -d db )
    else
      err "docker compose is not available."
      exit 1
    fi
  fi
fi

log "Waiting for Postgres to accept connections..."
for _ in $(seq 1 60); do
  if docker exec "$CONTAINER" pg_isready -U "$DB_USER" -d "$DB_NAME" >/dev/null 2>&1; then
    ok "Postgres is ready"
    break
  fi
  sleep 1
done
docker exec "$CONTAINER" pg_isready -U "$DB_USER" -d "$DB_NAME" >/dev/null 2>&1 \
  || { err "Postgres did not become ready in time."; exit 1; }

# ── 3. guardrail: refuse non-empty DB unless --wipe ──────────────────────────
TABLES="$(db_table_count)"
if [ "$TABLES" -gt 0 ] && [ "$WIPE" != 1 ]; then
  err "Database '$DB_NAME' already has $TABLES table(s)."
  err "Restoring over it would fail. Re-run with --wipe to drop & recreate the schema (destructive),"
  err "or restore into a fresh database with --dbname <name>."
  exit 1
fi

if [ "$WIPE" = 1 ]; then
  if [ "$YES" != 1 ]; then
    warn "This will DROP ALL objects in schema 'public' of database '$DB_NAME' and restore '${DUMP_FILE:-fresh schema}'."
    read -r -p "Type 'wipe' to continue: " ans || { err "Aborted (no input)."; exit 1; }
    [ "$ans" = "wipe" ] || { err "Aborted."; exit 1; }
  fi
  log "Dropping and recreating schema 'public'..."
  docker exec "$CONTAINER" sh -c 'PGPASSWORD="${POSTGRES_PASSWORD:-}" psql -U "$1" -d "$2" \
    -v ON_ERROR_STOP=1 -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"' _ "$DB_USER" "$DB_NAME"
  ok "Schema recreated"
fi

# ── 4. copy + validate + restore (with optional migrate+seed fallback) ───────
RESTORED=0
if [ -n "$DUMP_FILE" ]; then
  log "Copying dump into the container..."
  docker cp "$DUMP_FILE" "$CONTAINER:/tmp/restore.dump"

  log "Validating dump (pg_restore -l)..."
  if docker exec "$CONTAINER" sh -c 'pg_restore -l /tmp/restore.dump >/dev/null'; then
    ok "Dump is valid"
    log "Restoring into $CONTAINER:$DB_NAME (this may take a few minutes)..."
    START="$(date +%s)"
    if docker exec "$CONTAINER" sh -c 'PGPASSWORD="${POSTGRES_PASSWORD:-}" pg_restore -U "$1" -d "$2" \
      --no-owner --no-privileges --exit-on-error /tmp/restore.dump' _ "$DB_USER" "$DB_NAME"; then
      DURATION="$(( $(date +%s) - START ))"
      ok "Restore finished (${DURATION}s)"
      RESTORED=1
    else
      warn "pg_restore failed."
    fi
  else
    warn "Dump validation failed (pg_restore -l)."
  fi
  docker exec "$CONTAINER" sh -c 'rm -f /tmp/restore.dump' >/dev/null 2>&1 || true

  if [ "$RESTORED" -ne 1 ]; then
    if [ "$SEED_FALLBACK" = 1 ]; then
      warn "Falling back to clean schema migration + seed (--seed-fallback)..."
      docker exec "$CONTAINER" sh -c 'PGPASSWORD="${POSTGRES_PASSWORD:-}" psql -U "$1" -d "$2" \
        -v ON_ERROR_STOP=1 -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"' _ "$DB_USER" "$DB_NAME"
      run_prisma_deploy_and_status
      run_prisma_seed
      ok "Fallback migrate + seed complete."
      exit 0
    else
      err "Restore failed. Re-run with --wipe --seed-fallback to initialize via Prisma migrate + seed instead."
      exit 1
    fi
  fi
elif [ "$SEED_FALLBACK" = 1 ]; then
  run_prisma_deploy_and_status
  run_prisma_seed
  ok "Fresh migrate + seed complete."
  exit 0
fi

# ── 5. verification & pending Prisma migrations ──────────────────────────────
if [ "$VERIFY" = 1 ]; then
  log "Verifying restored data..."
  echo "  Tables : $(db_table_count)"
  psql_in -c "SELECT schemaname || '.' || relname AS table, n_live_tup AS rows \
FROM pg_stat_user_tables ORDER BY n_live_tup DESC LIMIT 10;"
  echo "  Total rows (approx): $(psql_in -tAc 'SELECT sum(n_live_tup) FROM pg_stat_user_tables;' | tr -d ' \r')"
fi

if [ "$RUN_PRISMA" = 1 ] && command -v npx >/dev/null 2>&1; then
  run_prisma_deploy_and_status \
    || warn "Prisma migrate deploy/status failed - check DATABASE_URL or run manually."
fi

log "Done. Dump restored: $DUMP_FILE"
