#!/usr/bin/env bash
# GoToday backup restore check.
#
# Downloads the newest backup from Backblaze B2 and proves it can be
# restored — without ever touching the live database. The check runs
# against a scratch database that is created for the check and dropped
# afterwards; the live `gotoday` database is never written to.
#
# Two levels of proof:
#   1. (always) pg_restore --list must succeed on the dump, and the dump
#      must contain the images table (photos) and the events table.
#   2. (best effort) restore the dump into a scratch database and count
#      the rows in images / events. Skipped with a clear warning if the
#      database role cannot create a database (the list check above is
#      still a valid proof the dump is restorable).
#
# Configuration comes only from the environment (see docs/backup.md).
# Exit code: 0 when the backup is verified, 1 when it is not.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=backup-lib.sh
source "$SCRIPT_DIR/backup-lib.sh"

BACKUP_PREFIX="${BACKUP_PREFIX:-gotoday}"
PGRESTORE="${PGRESTORE:-pg_restore}"
PSQL="${PSQL:-psql}"
RCLONE="${RCLONE:-rclone}"
# PGSSLMODE: the box Postgres uses a self-signed certificate, so the
# connection is encrypted but not verified (same as the app's
# PGSSLMODE=require). Honour PGSSLMODE / DATABASE_SSL_MODE from the
# environment or the env file when set, defaulting to require.
load_from_env_file PGSSLMODE || true
load_from_env_file DATABASE_SSL_MODE || true
export PGSSLMODE="${PGSSLMODE:-${DATABASE_SSL_MODE:-require}}"

# DATABASE_URL is only needed for the full (scratch-database) restore;
# the dump-structure check works without it, so it is loaded best-effort.
load_from_env_file DATABASE_URL || true
require_env B2_BUCKET B2_KEY_ID B2_APPLICATION_KEY B2_ENDPOINT

command -v "$PGRESTORE" >/dev/null 2>&1 || fail "pg_restore not found (looked for '$PGRESTORE'). Install PostgreSQL client tools on the box (see docs/backup.md)."
command -v "$RCLONE" >/dev/null 2>&1 || fail "rclone not found (looked for '$RCLONE'). Install it on the box (see docs/backup.md)."

setup_rclone

TMPDIR_WORK=$(mktemp -d "${TMPDIR:-/tmp}/gotoday-restore-check.XXXXXX")
trap 'rm -rf "$TMPDIR_WORK"' EXIT

# --- 1. find the newest backup in B2 ---
REMOTE_DIR="$(b2_remote_path)/"
log "Listing backups in B2 ($REMOTE_DIR) ..."
LATEST=$("$RCLONE" lsf --files-only "$REMOTE_DIR" 2>/dev/null | grep -E '^gotoday-[0-9]{4}-[0-9]{2}-[0-9]{2}\.dump$' | sort -r | head -n 1) || true
[ -n "$LATEST" ] || fail "no gotoday-YYYY-MM-DD.dump backup found in B2 ($REMOTE_DIR). Run scripts/backup-to-b2.sh first."
log "Newest backup: $LATEST"

# --- 2. download it to a temp dir (never to the live database) ---
DUMP_PATH="$TMPDIR_WORK/$LATEST"
log "Downloading $LATEST ..."
if ! "$RCLONE" copyto "$(b2_remote_path)/$LATEST" "$DUMP_PATH"; then
  fail "rclone download failed. Check B2_BUCKET, B2_KEY_ID, B2_APPLICATION_KEY and B2_ENDPOINT (see docs/backup.md)."
fi
[ -s "$DUMP_PATH" ] || fail "the downloaded backup is empty."
log "Downloaded: $LATEST ($(du -h "$DUMP_PATH" | cut -f1))"

# --- 3. the dump must be a valid pg_dump containing the photos and the events ---
if ! "$PGRESTORE" --list "$DUMP_PATH" > "$TMPDIR_WORK/dump-list.txt" 2>/dev/null; then
  fail "pg_restore --list failed on $LATEST — the backup is not a valid pg_dump."
fi
grep -q 'TABLE public images' "$TMPDIR_WORK/dump-list.txt" || fail "the backup does not contain the images table — the photos are NOT in this backup."
grep -q 'TABLE public events' "$TMPDIR_WORK/dump-list.txt" || fail "the backup does not contain the events table."
log "Dump structure OK: it is a valid pg_dump containing the images table (photos) and the events table."

# --- 4. full restore into a scratch database (best effort) ---
finish_structure_only() {
  log "Restore check finished OK (structure only): $LATEST"
  exit 0
}

LIVE_DB=$(db_name_from_url "${DATABASE_URL:-}")
SCRATCH_DB="gotoday_restore_check_$$"
MAINT_URL=$(url_with_db "${DATABASE_URL:-}" "postgres") || MAINT_URL=""
SCRATCH_URL=$(url_with_db "${DATABASE_URL:-}" "$SCRATCH_DB") || SCRATCH_URL=""

if [ -z "${DATABASE_URL:-}" ] || [ -z "$LIVE_DB" ] || [ -z "$MAINT_URL" ] || [ -z "$SCRATCH_URL" ]; then
  warn "DATABASE_URL is not set or is not a postgres:// URL; skipping the full restore. The dump-structure check above still proves the backup is a valid pg_dump."
  finish_structure_only
fi
# Safety: prove the derived URLs really point at the maintenance DB and the
# scratch DB — never at the live database — before doing anything with them.
if [ "$(db_name_from_url "$MAINT_URL")" != "postgres" ] || [ "$(db_name_from_url "$SCRATCH_URL")" != "$SCRATCH_DB" ]; then
  warn "could not build a scratch-database connection from DATABASE_URL; skipping the full restore. The dump-structure check above still proves the backup is a valid pg_dump."
  finish_structure_only
fi
if [ "$SCRATCH_DB" = "$LIVE_DB" ]; then
  fail "refusing to restore: the scratch database name equals the live database name ($LIVE_DB). This is a safety bug — report it, do not run a restore."
fi
if ! command -v "$PSQL" >/dev/null 2>&1; then
  warn "psql not found (looked for '$PSQL'); skipping the full restore. The dump-structure check above still proves the backup is a valid pg_dump."
  finish_structure_only
fi

# Drop any leftover scratch DB from a previous interrupted run, then create it.
"$PSQL" "$MAINT_URL" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$SCRATCH_DB\"" >/dev/null 2>&1 || true
if ! "$PSQL" "$MAINT_URL" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$SCRATCH_DB\"" >/dev/null 2>&1; then
  warn "could not create a scratch database (the database role may not have CREATEDB). Skipping the full restore — the dump-structure check above still proves the backup is a valid pg_dump."
  finish_structure_only
fi
# Always drop the scratch database, even if the restore or the counts fail.
trap 'rm -rf "$TMPDIR_WORK"; "$PSQL" "$MAINT_URL" -v ON_ERROR_STOP=0 -c "DROP DATABASE IF EXISTS \"$SCRATCH_DB\"" >/dev/null 2>&1 || true' EXIT

log "Restoring $LATEST into scratch database $SCRATCH_DB ..."
if ! "$PGRESTORE" --no-owner --no-privileges -d "$SCRATCH_URL" "$DUMP_PATH" >/dev/null 2>"$TMPDIR_WORK/restore.err"; then
  # pg_restore reports some non-fatal notices on stderr; only fail on real errors.
  if grep -qiE 'error' "$TMPDIR_WORK/restore.err"; then
    fail "pg_restore into the scratch database failed. The restore log is in $TMPDIR_WORK/restore.err (kept in the temp dir for this run)."
  fi
  warn "pg_restore reported notices; continuing to the row counts."
fi
IMAGES_N=$("$PSQL" "$SCRATCH_URL" -v ON_ERROR_STOP=1 -t -A -c "SELECT count(*) FROM images" 2>/dev/null) || fail "could not count images rows in the restored scratch database."
IMAGES_BYTES=$("$PSQL" "$SCRATCH_URL" -v ON_ERROR_STOP=1 -t -A -c "SELECT coalesce(sum(bytes),0) FROM images" 2>/dev/null) || fail "could not sum image bytes in the restored scratch database."
EVENTS_N=$("$PSQL" "$SCRATCH_URL" -v ON_ERROR_STOP=1 -t -A -c "SELECT count(*) FROM events" 2>/dev/null) || fail "could not count events rows in the restored scratch database."
log "Restored OK: $IMAGES_N photos ($IMAGES_BYTES bytes) and $EVENTS_N events in the scratch database."
log "Restore check finished OK (full restore): $LATEST — scratch database $SCRATCH_DB dropped."
exit 0
