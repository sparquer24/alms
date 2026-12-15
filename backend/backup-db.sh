#!/bin/sh
# backup-db.sh
#
# Backs up the ALMS PostgreSQL database (`alms-db`, user `alms`, db `alms`),
# verifies the dump with both `pg_restore -l` and a temporary-database test restore,
# writes to BACKUP_DIR (default <script dir>/backups or /backups in container),
# and prunes backups older than KEEP_DAYS days (default 14).
#
# Supports two execution modes:
#   1. Container mode (when PGHOST is set or /.dockerenv exists): connects directly over TCP to PGHOST:PGPORT
#   2. Host mode: uses `docker exec` against CONTAINER (default alms-db)
#
# Usage:
#   sh backup-db.sh
# Env:
#   CONTAINER (default alms-db)   PGHOST (container mode)   PGPORT (default 5432)
#   DB_USER (default POSTGRES_USER or alms)   DB_NAME (default POSTGRES_DB or alms)
#   KEEP_DAYS (default 14)   BACKUP_DIR (default <script dir>/backups)
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
CONTAINER="${CONTAINER:-alms-db}"
PGPORT="${PGPORT:-5432}"
DB_USER="${DB_USER:-${POSTGRES_USER:-alms}}"
DB_NAME="${DB_NAME:-${POSTGRES_DB:-alms}}"
KEEP_DAYS="${KEEP_DAYS:-14}"
BACKUP_DIR="${BACKUP_DIR:-$SCRIPT_DIR/backups}"
LOG_FILE="$BACKUP_DIR/backup.log"

mkdir -p "$BACKUP_DIR"

log() {
  printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" | tee -a "$LOG_FILE"
}

# Validate identifiers before interpolating into SQL
case "$DB_NAME" in
  ''|*[!A-Za-z0-9_]*)
    log "ERROR: invalid DB_NAME '$DB_NAME'"
    exit 1
    ;;
esac
case "$DB_USER" in
  ''|*[!A-Za-z0-9_]*)
    log "ERROR: invalid DB_USER '$DB_USER'"
    exit 1
    ;;
esac

VERIFY_DB="${DB_NAME}_backup_verify"
IN_CONTAINER=0
if [ -n "${PGHOST:-}" ] || [ -f "/.dockerenv" ]; then
  IN_CONTAINER=1
  PGHOST="${PGHOST:-alms-db}"
fi

TIMESTAMP="$(date '+%Y%m%d-%H%M%S')"
DUMP_FILE="$BACKUP_DIR/db-$TIMESTAMP.dump"
CONTAINER_TMP="/tmp/alms-backup-$TIMESTAMP.dump"

cleanup() {
  if [ "$IN_CONTAINER" -eq 1 ]; then
    PGPASSWORD="${POSTGRES_PASSWORD:-${PGPASSWORD:-}}" \
      psql -h "$PGHOST" -p "$PGPORT" -U "$DB_USER" -d postgres \
      -v ON_ERROR_STOP=0 -c "DROP DATABASE IF EXISTS \"$VERIFY_DB\" WITH (FORCE);" >/dev/null 2>&1 || true
  else
    docker exec "$CONTAINER" sh -c \
      'PGPASSWORD="${POSTGRES_PASSWORD:-}" psql -U "$1" -d postgres -v ON_ERROR_STOP=0 -c "DROP DATABASE IF EXISTS \"$2\" WITH (FORCE);" >/dev/null 2>&1 || true; rm -f "$3"' \
      _ "$DB_USER" "$VERIFY_DB" "$CONTAINER_TMP" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT INT TERM

log "Starting backup (mode: $([ "$IN_CONTAINER" -eq 1 ] && echo "container->$PGHOST:$PGPORT" || echo "host->$CONTAINER"), db: $DB_NAME, user: $DB_USER, keep: ${KEEP_DAYS}d)..."

if [ "$IN_CONTAINER" -eq 1 ]; then
  export PGPASSWORD="${POSTGRES_PASSWORD:-${PGPASSWORD:-}}"

  if ! pg_isready -h "$PGHOST" -p "$PGPORT" -U "$DB_USER" -d "$DB_NAME" >/dev/null 2>&1; then
    log "ERROR: Postgres at $PGHOST:$PGPORT is not ready - backup aborted"
    exit 1
  fi

  if ! pg_dump -h "$PGHOST" -p "$PGPORT" -U "$DB_USER" -d "$DB_NAME" -Fc -f "$DUMP_FILE"; then
    rm -f "$DUMP_FILE"
    log "ERROR: pg_dump failed"
    exit 1
  fi

  if ! pg_restore -l "$DUMP_FILE" >/dev/null 2>&1; then
    log "ERROR: dump validation failed (pg_restore -l)"
    exit 1
  fi

  # Real verification: test-restore into a temporary DB and inspect restored tables
  psql -h "$PGHOST" -p "$PGPORT" -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$VERIFY_DB\" WITH (FORCE);" >/dev/null
  psql -h "$PGHOST" -p "$PGPORT" -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 \
    -c "CREATE DATABASE \"$VERIFY_DB\";" >/dev/null

  if ! pg_restore -h "$PGHOST" -p "$PGPORT" -U "$DB_USER" -d "$VERIFY_DB" \
    --no-owner --no-privileges --exit-on-error "$DUMP_FILE" >/dev/null 2>&1; then
    log "ERROR: dump test-restore verification failed against temporary DB '$VERIFY_DB'"
    exit 1
  fi

  VERIFIED_TABLES="$(psql -h "$PGHOST" -p "$PGPORT" -U "$DB_USER" -d "$VERIFY_DB" -tAc \
    "SELECT count(*) FROM pg_tables WHERE schemaname = 'public';" | tr -d ' \r')"
  psql -h "$PGHOST" -p "$PGPORT" -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$VERIFY_DB\" WITH (FORCE);" >/dev/null
else
  if ! docker ps --format '{{.Names}}' | grep -Fqx "$CONTAINER"; then
    log "ERROR: container '$CONTAINER' is not running (is Docker running?) - backup aborted"
    exit 1
  fi

  if ! docker exec "$CONTAINER" sh -c \
    'PGPASSWORD="${POSTGRES_PASSWORD:-}" pg_dump -U "$1" -d "$2" -Fc -f "$3"' \
    _ "$DB_USER" "$DB_NAME" "$CONTAINER_TMP"; then
    log "ERROR: pg_dump failed"
    exit 1
  fi

  if ! docker exec "$CONTAINER" sh -c 'pg_restore -l "$1" >/dev/null' _ "$CONTAINER_TMP"; then
    log "ERROR: dump validation failed (pg_restore -l)"
    exit 1
  fi

  # Real verification: test-restore into a temporary DB inside the container
  if ! docker exec "$CONTAINER" sh -c '
    set -eu
    export PGPASSWORD="${POSTGRES_PASSWORD:-}"
    psql -U "$1" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$2\" WITH (FORCE);" >/dev/null
    psql -U "$1" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$2\";" >/dev/null
    pg_restore -U "$1" -d "$2" --no-owner --no-privileges --exit-on-error "$3" >/dev/null
  ' _ "$DB_USER" "$VERIFY_DB" "$CONTAINER_TMP"; then
    log "ERROR: dump test-restore verification failed against temporary DB '$VERIFY_DB'"
    exit 1
  fi

  VERIFIED_TABLES="$(docker exec "$CONTAINER" sh -c \
    'PGPASSWORD="${POSTGRES_PASSWORD:-}" psql -U "$1" -d "$2" -tAc "SELECT count(*) FROM pg_tables WHERE schemaname = '\''public'\'';"' \
    _ "$DB_USER" "$VERIFY_DB" | tr -d ' \r')"

  docker exec "$CONTAINER" sh -c \
    'PGPASSWORD="${POSTGRES_PASSWORD:-}" psql -U "$1" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$2\" WITH (FORCE);" >/dev/null' \
    _ "$DB_USER" "$VERIFY_DB"

  if ! docker cp "$CONTAINER:$CONTAINER_TMP" "$DUMP_FILE"; then
    log "ERROR: docker cp failed"
    exit 1
  fi
  docker exec "$CONTAINER" rm -f "$CONTAINER_TMP" >/dev/null 2>&1 || true
fi

# Prune backups older than KEEP_DAYS (keeps the KEEP_DAYS most recent days)
PRUNE_AGE="$((KEEP_DAYS - 1))"
if [ "$PRUNE_AGE" -lt 0 ]; then
  PRUNE_AGE=0
fi
find "$BACKUP_DIR" -maxdepth 1 -name 'db-*.dump' -mtime +"$PRUNE_AGE" -exec rm -f {} + 2>/dev/null || true
KEPT="$(find "$BACKUP_DIR" -maxdepth 1 -name 'db-*.dump' | wc -l | tr -d ' ')"

SIZE="$(du -h "$DUMP_FILE" | cut -f1)"
log "OK: backup written to $DUMP_FILE ($SIZE), verified $VERIFIED_TABLES public table(s) via test restore, $KEPT backup(s) kept"
