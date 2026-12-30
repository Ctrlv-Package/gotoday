#!/usr/bin/env bash
# Shared helpers for the GoToday B2 backup scripts (backup-to-b2.sh and
# backup-restore-check.sh). Sourced, never run directly.
# No secrets here — everything comes from the environment (see docs/backup.md).

# --- logging ---
log()  { printf '[%s] %s
' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }
warn() { printf '[%s] WARNING: %s
' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >&2; }
fail() { printf '[%s] ERROR: %s
' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >&2; exit 1; }

# --- env file (box) ---
# The box keeps its config in /opt/gotoday/.env.local. Load a variable from
# that file (last match wins) only if it is not already in the environment.
# The file is read, never executed, so a password with shell characters is safe.
GOTODAY_ENV_FILE="${GOTODAY_ENV_FILE:-/opt/gotoday/.env.local}"

# Read a KEY=VALUE line from the env file (last match wins). Handles an
# optional leading "export " and surrounding single/double quotes.
env_file_value() {
  local key="$1" file="$2" line val
  [ -f "$file" ] || return 1
  line=$(grep -E "^(export[[:space:]]+)?${key}=" "$file" 2>/dev/null | tail -n 1) || return 1
  [ -n "$line" ] || return 1
  val=${line#*=}
  val=${val%$'\r'}             # strip a trailing carriage return
  val=${val#\"}; val=${val%\"}   # strip surrounding double quotes
  val=${val#\'}; val=${val%\'}   # strip surrounding single quotes
  printf '%s' "$val"
}

# Load one variable from the env file if it is not already set.
load_from_env_file() {
  local key="$1" val
  if [ -n "${!key:-}" ]; then return 0; fi
  val=$(env_file_value "$key" "$GOTODAY_ENV_FILE") || return 1
  [ -n "$val" ] || return 1
  printf -v "$key" '%s' "$val"
  export "$key"
  return 0
}

# Load the named variables from the env file when they are not already set.
# Fails loudly (naming the missing one) if any is still unset afterwards.
require_env() {
  local key missing=""
  for key in "$@"; do
    load_from_env_file "$key" || true
    if [ -z "${!key:-}" ]; then missing="${missing}${missing:+, }${key}"; fi
  done
  if [ -n "$missing" ]; then
    fail "missing required configuration: ${missing}. Put them in ${GOTODAY_ENV_FILE} (see docs/backup.md) or export them before running this script."
  fi
}

# --- rclone (B2, S3-compatible) ---
# Configure the "b2" remote purely from environment variables, so no
# credentials are ever written to an rclone config file.
setup_rclone() {
  : "${B2_BUCKET:?}" "${B2_KEY_ID:?}" "${B2_APPLICATION_KEY:?}" "${B2_ENDPOINT:?}"
  export RCLONE_CONFIG_B2_TYPE=s3
  export RCLONE_CONFIG_B2_PROVIDER=Backblaze
  export RCLONE_CONFIG_B2_ACCESS_KEY_ID="$B2_KEY_ID"
  export RCLONE_CONFIG_B2_SECRET_ACCESS_KEY="$B2_APPLICATION_KEY"
  export RCLONE_CONFIG_B2_ENDPOINT="$B2_ENDPOINT"
  export RCLONE_CONFIG_B2_REGION="${B2_REGION:-us-west-000}"
  export RCLONE_CONFIG_B2_ACL=private
  # The application key is scoped to this one bucket and can never create
  # buckets, so rclone must not check for / try to create the bucket (it is
  # created by hand in Step 1 of docs/backup.md).
  export RCLONE_CONFIG_B2_NO_CHECK_BUCKET=true
}

# b2://<bucket>/<prefix> — the prefix keeps backups in one folder.
b2_remote_path() {
  printf 'b2:%s/%s' "$B2_BUCKET" "${BACKUP_PREFIX:-gotoday}"
}

# --- postgres URL helpers ---
# Extract the database name from a postgres:// URL (the path component).
db_name_from_url() {
  local url="$1" rest
  rest=${url#*://}          # strip scheme://
  rest=${rest#*@}           # strip user:pass@
  rest=${rest#*/}           # strip host[:port]/
  rest=${rest%%\?*}         # strip a query string
  rest=${rest%%/*}           # strip anything after the db name
  printf '%s' "$rest"
}

# Replace the database name in a postgres:// URL (for the maintenance DB
# "postgres" and for a scratch database). Returns non-zero if the URL does
# not look like a postgres:// URL.
url_with_db() {
  local url="$1" db="$2"
  case "$url" in
    postgres://*|postgresql://*)
      printf '%s' "$url" | sed -E "s#^(postgres(ql)?://[^/]+/)[^/?]*#\1${db}#"
      ;;
    *) return 1 ;;
  esac
}
