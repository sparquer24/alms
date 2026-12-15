#!/bin/sh
# docker-backup.sh
#
# Entrypoint loop for the `db-backup` service in docker-compose.unified.yml.
# Waits for alms-db readiness, runs an initial backup if none exists for today,
# and then runs backup-db.sh daily at BACKUP_HOUR (default 02:00 container time).
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
BACKUP_SCRIPT="${BACKUP_SCRIPT:-$SCRIPT_DIR/backup-db.sh}"
PGHOST="${PGHOST:-alms-db}"
PGPORT="${PGPORT:-5432}"
DB_USER="${DB_USER:-${POSTGRES_USER:-alms}}"
DB_NAME="${DB_NAME:-${POSTGRES_DB:-alms}}"
BACKUP_DIR="${BACKUP_DIR:-/backups}"
BACKUP_HOUR="${BACKUP_HOUR:-2}"

mkdir -p "$BACKUP_DIR"

echo "[db-backup] Waiting for $PGHOST:$PGPORT ($DB_NAME)..."
until pg_isready -h "$PGHOST" -p "$PGPORT" -U "$DB_USER" -d "$DB_NAME" >/dev/null 2>&1; do
  sleep 2
done
echo "[db-backup] Postgres is ready."

# Run an immediate backup if no backup exists for today
TODAY="$(date '+%Y%m%d')"
if ! find "$BACKUP_DIR" -maxdepth 1 -name "db-${TODAY}-*.dump" | grep -q .; then
  echo "[db-backup] No backup found for $TODAY; running initial backup..."
  sh "$BACKUP_SCRIPT" || echo "[db-backup] WARNING: initial backup failed; will retry on schedule" >&2
fi

TARGET_SEC=$(( ${BACKUP_HOUR#0} * 3600 ))

while true; do
  H="$(date '+%H')"
  M="$(date '+%M')"
  S="$(date '+%S')"
  NOW_SEC=$(( ${H#0} * 3600 + ${M#0} * 60 + ${S#0} ))

  if [ "$NOW_SEC" -lt "$TARGET_SEC" ]; then
    SLEEP_SEC=$(( TARGET_SEC - NOW_SEC ))
  else
    SLEEP_SEC=$(( 86400 - NOW_SEC + TARGET_SEC ))
  fi

  echo "[db-backup] Next scheduled backup in ${SLEEP_SEC}s (at $(printf '%02d:00' "$BACKUP_HOUR"))."
  sleep "$SLEEP_SEC"

  sh "$BACKUP_SCRIPT" || echo "[db-backup] ERROR: scheduled backup failed" >&2
  # Avoid double-triggering within the same second
  sleep 2
done
