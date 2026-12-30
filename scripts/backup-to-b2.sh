#!/usr/bin/env bash
# GoToday daily backup to Backblaze B2.
#
# What it backs up: the whole `gotoday` PostgreSQL database, as one
# pg_dump custom-format file. That single dump IS the photo backup too:
# every stored photo lives in the database (the `images` table, `data`
# bytea, served as /img/<key>) — there are no photo files on disk to tar.
# The only photo file outside the database is public/seed-photos/ in the
# repo itself, which git already backs up.
#
# Runs on the Hetzner box (daily cron, see docs/backup.md). Configuration
# comes only from the environment (see docs/backup.md) — no credentials
# are in this script or in the repo.
#
# Exit code: 0 on success, 1 on any failure (with a clear ERROR line).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=backup-lib.sh
source "$SCRIPT_DIR/backup-lib.sh"

# --- configuration ---
BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-7}"
BACKUP_PREFIX="${BACKUP_PREFIX:-gotoday}"
PGDUMP="${PGDUMP:-pg_dump}"
PGRESTORE="${PGRESTORE:-pg_restore}"
RCLONE="${RCLONE:-rclone}"
# PGSSLMODE: the box Postgres uses a self-signed certificate, so the
# connection is encrypted but not verified (same as the app's
# PGSSLMODE=require). Honour PGSSLMODE / DATABASE_SSL_MODE from the
# environment or the env file when set, defaulting to require.
load_from_env_file PGSSLMODE || true
load_from_env_file DATABASE_SSL_MODE || true
export PGSSLMODE="${PGSSLMODE:-${DATABASE_SSL_MODE:-require}}"

require_env DATABASE_URL B2_BUCKET B2_KEY_ID B2_APPLICATION_KEY B2_ENDPOINT

command -v "$PGDUMP" >/dev/null 2>&1 || fail "pg_dump not found (looked for '$PGDUMP'). Install PostgreSQL client tools on the box (see docs/backup.md)."
command -v "$PGRESTORE" >/dev/null 2>&1 || fail "pg_restore not found (looked for '$PGRESTORE'). Install PostgreSQL client tools on the box (see docs/backup.md)."
command -v "$RCLONE" >/dev/null 2>&1 || fail "rclone not found (looked for '$RCLONE'). Install it on the box (see docs/backup.md)."

DB_NAME=$(db_name_from_url "$DATABASE_URL")
[ -n "$DB_NAME" ] || log "WARNING: could not read the database name from DATABASE_URL; continuing with the dump anyway."
log "GoToday backup starting (database: ${DB_NAME:-unknown}, bucket: $B2_BUCKET, keep: ${BACKUP_KEEP_DAYS} days)"

TMPDIR_WORK=$(mktemp -d "${TMPDIR:-/tmp}/gotoday-backup.XXXXXX")
trap 'rm -rf "$TMPDIR_WORK"' EXIT

DATESTAMP=$(date '+%Y-%m-%d')
DUMP_NAME="gotoday-${DATESTAMP}.dump"
DUMP_PATH="$TMPDIR_WORK/$DUMP_NAME"

# --- 1. dump the database (custom format: compressed, restorable with pg_restore) ---
log "Dumping the database to $DUMP_NAME ..."
if ! "$PGDUMP" -Fc --no-owner --no-privileges --dbname="$DATABASE_URL" -f "$DUMP_PATH"; then
  fail "pg_dump failed. Check DATABASE_URL and that the database is reachable (PGSSLMODE=$PGSSLMODE)."
fi
[ -s "$DUMP_PATH" ] || fail "pg_dump produced an empty file — the backup is not usable."
DUMP_SIZE=$(du -h "$DUMP_PATH" | cut -f1)
log "Dump written: $DUMP_NAME ($DUMP_SIZE)"

# --- 2. prove the photos are in the dump (the images table holds every stored photo) ---
if ! "$PGRESTORE" --list "$DUMP_PATH" > "$TMPDIR_WORK/dump-list.txt" 2>/dev/null; then
  fail "pg_restore --list failed on the dump — the dump file is not a valid pg_dump."
fi
grep -q 'TABLE public images' "$TMPDIR_WORK/dump-list.txt" || fail "the dump does not contain the images table — the photos are NOT backed up."
grep -q 'TABLE public events' "$TMPDIR_WORK/dump-list.txt" || fail "the dump does not contain the events table — the backup is incomplete."
log "Dump verified: it contains the images table (photos) and the events table."

# --- 3. upload to B2 ---
setup_rclone
REMOTE="$(b2_remote_path)/$DUMP_NAME"
log "Uploading to B2: $REMOTE ..."
if ! "$RCLONE" copyto "$DUMP_PATH" "$REMOTE"; then
  fail "rclone upload failed. Check B2_BUCKET, B2_KEY_ID, B2_APPLICATION_KEY and B2_ENDPOINT (see docs/backup.md)."
fi
# Confirm the object is really there, with its size.
REMOTE_LS=$("$RCLONE" ls "$REMOTE" 2>/dev/null) || fail "upload finished but the object is not listed in B2 — the backup did not land."
REMOTE_SIZE=$(printf '%s' "$REMOTE_LS" | awk '{print $1}')
log "Upload complete: $REMOTE (${REMOTE_SIZE:-unknown} bytes)"

# --- 4. prune backups older than the retention window ---
log "Pruning backups older than ${BACKUP_KEEP_DAYS} days ..."
if ! "$RCLONE" delete --min-age "${BACKUP_KEEP_DAYS}d" "$(b2_remote_path)/"; then
  warn "pruning old backups failed (the new backup above is safe); check rclone access to the bucket."
else
  log "Prune done."
fi

log "GoToday backup finished OK: $DUMP_NAME ($DUMP_SIZE) -> $REMOTE"
exit 0
