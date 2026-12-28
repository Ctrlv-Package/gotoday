#!/usr/bin/env bash
#
# deploy.sh — GoToday box auto-deploy (Hetzner production server)
#
# Runs from root's crontab every 5 minutes. If origin/main has commits the
# box does not, it pulls them, builds, and — only after a successful build —
# restarts the app and health-checks it. If nothing is new, it exits quietly.
#
# Install (root crontab, as a SECOND line — the existing daily places-ingest
# entry at 19:30 UTC stays exactly as it is):
#
#   */5 * * * * /opt/gotoday/scripts/deploy.sh
#
# If the file arrives from git without its executable bit, set it once:
#
#   chmod +x /opt/gotoday/scripts/deploy.sh
#
# Safety properties:
#   - flock: overlapping runs cannot collide; a second run exits quietly.
#   - Fast-forward only: git pull --ff-only. Never force, never reset. A
#     diverged or locally modified tree makes the run log an error and stop.
#   - Build gate: the running app is restarted ONLY if `npm run build`
#     exits 0. A failed build leaves the live app completely untouched.
#   - Guard window: no deploys 19:25–19:45 UTC, while the daily
#     places-ingest runs; the next cron cycle picks the deploy up.
#   - Self-copy: the script re-executes from /tmp so a pull that updates
#     deploy.sh itself cannot corrupt the run already in progress.
#   - Runs that act (or fail) write timestamped lines to
#     /opt/gotoday/deploy.log; a no-change run logs nothing.
#
# NOTE: this script has never been executed anywhere. The first live run
# on the box is the real proof it works.

set -u

APP_DIR=/opt/gotoday
LOG_FILE="$APP_DIR/deploy.log"
LOCK_FILE="$APP_DIR/.deploy.lock"
HEALTH_URL="http://127.0.0.1:3000/api/db-health"

# cron runs with a minimal PATH. Add the standard locations and any nvm
# Node bin dir present on the box (no Node version is hardcoded).
PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"
for nvm_bin in /root/.nvm/versions/node/*/bin; do
  if [ -d "$nvm_bin" ]; then
    PATH="$nvm_bin:$PATH"
  fi
done
export PATH

log() {
  printf '%s %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*" >>"$LOG_FILE"
}

# Re-exec from a stable copy outside the repo (see header). The marker
# variable keeps this from looping.
SELF_COPY=/tmp/gotoday-deploy-running.sh
if [ "${DEPLOY_REEXEC:-}" != "1" ]; then
  cp "$0" "$SELF_COPY" || exit 1
  DEPLOY_REEXEC=1 exec bash "$SELF_COPY"
fi

cd "$APP_DIR" || {
  log "ERROR: cannot cd to $APP_DIR"
  exit 1
}

# One deploy at a time. If the lock is held, another run is working — go away.
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  exit 0
fi

# Guard window for the daily places-ingest run (19:30 UTC).
now_hm=$((10#$(date -u '+%H%M')))
if [ "$now_hm" -ge 1925 ] && [ "$now_hm" -le 1945 ]; then
  log "deferred for places-ingest window"
  exit 0
fi

if ! fetch_out=$(git fetch origin main 2>&1); then
  log "ERROR: git fetch origin main failed: $fetch_out"
  exit 1
fi

local_head=$(git rev-parse HEAD)
remote_head=$(git rev-parse FETCH_HEAD)
if [ -z "$local_head" ] || [ -z "$remote_head" ]; then
  log "ERROR: cannot resolve HEAD or FETCH_HEAD"
  exit 1
fi

if [ "$local_head" = "$remote_head" ]; then
  # Nothing new: stay silent.
  exit 0
fi

log "deploying ${local_head} -> ${remote_head}"

if ! git pull --ff-only origin main >>"$LOG_FILE" 2>&1; then
  log "ERROR: git pull --ff-only failed; running app NOT restarted"
  exit 1
fi

log "build started (${remote_head})"
if ! npm run build >>"$LOG_FILE" 2>&1; then
  log "ERROR: build FAILED (${remote_head}); running app NOT restarted"
  exit 1
fi
log "build ok (${remote_head})"

# Restart — only ever reached after a successful build. pkill matches the
# next-server process itself (the npm wrapper alone is not the server);
# tolerate "no process matched".
pkill -f next-server || true
sleep 2
if ! setsid --fork npm start >>"$LOG_FILE" 2>&1; then
  log "ERROR: npm start failed to launch (${remote_head})"
  exit 1
fi

# Health check: poll for up to ~30 seconds while the app comes up.
healthy=""
attempt=1
while [ "$attempt" -le 6 ]; do
  sleep 5
  body=$(curl -fsS "$HEALTH_URL" 2>/dev/null) || body=""
  case "$body" in
    *'"ok":true'*)
      healthy=1
      break
      ;;
  esac
  attempt=$((attempt + 1))
done

if [ -n "$healthy" ]; then
  log "deployed ${remote_head}; health ok:true"
  exit 0
fi

log "ERROR: deployed ${remote_head} but health check never returned ok:true"
exit 1
