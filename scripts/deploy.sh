#!/usr/bin/env bash
#
# deploy.sh — GoToday box auto-deploy (Hetzner production server)
#
# Runs from root's crontab every 5 minutes. If origin/main has commits the
# box does not, it pulls them, builds, and — only after a successful build —
# restarts the app and health-checks it. If nothing is new and the current
# commit's build already succeeded, it exits quietly.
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
#   - flock: overlapping runs cannot collide; a second run logs
#     "deploy skipped: lock held" and exits (loud, not silent — see the
#     fd-inheritance warning at the lock below for why).
#   - Fast-forward only: git pull --ff-only. Never force, never reset. A
#     diverged or locally modified tree makes the run log an error and stop.
#   - Build gate: the running app is restarted ONLY if `npm run build`
#     exits 0. A failed build leaves the live app completely untouched.
#   - Dependency install: when the changes since the last successful
#     build touch package-lock.json, `npm install` runs BEFORE the
#     build; a failed install aborts the deploy exactly like a failed
#     build (running app untouched). (Before this, deploy never
#     installed dependencies at all: the box's node_modules predated
#     @playwright/test, so once the Playwright e2e files landed, every
#     build failed the TypeScript check — Jan 2, 2027 outage.)
#   - Failed builds are retried: /opt/gotoday/.deploy-last-good records
#     the last commit whose build SUCCEEDED. A run is a quiet no-op
#     only when HEAD equals that commit, so a commit whose build failed
#     is rebuilt on every later tick until it succeeds — never mistaken
#     for deployed just because HEAD already matches origin.
#   - Restart waits for death: after SIGTERM the script polls (1s interval,
#     ~15s deadline) until no next-server process remains AND port 3000
#     refuses connections, escalating to SIGKILL after ~8s. If the port is
#     still held at the deadline it logs an error and exits WITHOUT
#     starting a new server. (The first live run's bare `sleep 2` lost
#     this race: the new server died EADDRINUSE, the old one finished
#     dying right after, and the site was down until a manual restart.)
#   - Guard window: no deploys 19:25–19:45 UTC, while the daily
#     places-ingest runs; the next cron cycle picks the deploy up.
#   - Self-copy: the script re-executes from /tmp so a pull that updates
#     deploy.sh itself cannot corrupt the run already in progress.
#   - Runs that act (or fail) write timestamped lines to
#     /opt/gotoday/deploy.log; a no-change run logs nothing.
#   - Auth-origin check: after a healthy deploy, scripts/check-auth-origin.sh
#     verifies Google sign-in points at the public site, never the internal
#     localhost origin (the Dec 30, 2026 redirect_uri_mismatch bug). A
#     failure writes a loud AUTH CHECK FAILED line to the log but never
#     fails or rolls back the deploy — the deploy already succeeded.
#
# NOTE: the first live run (Dec 28, 2026) deployed the code but its
# restart raced the old server and took the site down for ~5 minutes (see
# the restart bullet above). The wait-for-death restart fix is unproven
# until the next live deploy runs it.

set -u

APP_DIR=/opt/gotoday
LOG_FILE="$APP_DIR/deploy.log"
LOCK_FILE="$APP_DIR/.deploy.lock"
LAST_GOOD_FILE="$APP_DIR/.deploy-last-good"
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

# One deploy at a time. The lock is fd 9 on the lock file, flock-ed.
#
# FD-INHERITANCE TRAP (bit us Dec 29, 2026 — do not reintroduce): an
# flock is released only when EVERY fd referring to it has been closed,
# and children inherit their parent's open fds. The restart section
# below launches the app as a daemon; if that launch inherits fd 9,
# the app holds this lock for its entire life, every later deploy run
# fails flock -n, and nothing ever deploys again. (The diagnosis then:
# fuser on the lock file showed the app's own pid — the app started by
# the Dec 29 deploy had been holding the lock ever since.) Two rules
# keep it from coming back:
#   1. The app launch closes fd 9 (9>&-) — see the restart section.
#      Any future long-lived child must do the same.
#   2. A blocked run LOGS that it was blocked (with the holder's pid
#      when fuser is available). One line per cron tick while broken
#      is intended: loud beats silent. No-change runs stay silent.
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  holder=""
  if command -v fuser >/dev/null 2>&1; then
    holder=$(fuser "$LOCK_FILE" 2>/dev/null | tr -d '\n' | sed 's/^ *//; s/ *$//')
  fi
  if [ -n "$holder" ]; then
    log "deploy skipped: lock held by pid ${holder}"
  else
    log "deploy skipped: lock held"
  fi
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

# The last commit whose build SUCCEEDED on this box. A run is a quiet
# no-op ONLY when HEAD already equals it: if HEAD matches origin but
# this commit's build failed (or never ran), fall through and build —
# otherwise a failed build would be mistaken for a deployed one and
# never retried (Jan 2, 2027: HEAD sat at a commit whose build had
# failed, every tick no-oped, and nothing ever rebuilt it).
last_good=""
if [ -f "$LAST_GOOD_FILE" ]; then
  last_good=$(tr -d '[:space:]' <"$LAST_GOOD_FILE")
fi

if [ "$local_head" = "$remote_head" ] && [ "$local_head" = "$last_good" ]; then
  # Nothing new, and this commit's build already succeeded: stay silent.
  exit 0
fi

target_head="$remote_head"

if [ "$local_head" != "$remote_head" ]; then
  log "deploying ${local_head} -> ${remote_head}"

  if ! git pull --ff-only origin main >>"$LOG_FILE" 2>&1; then
    log "ERROR: git pull --ff-only failed; running app NOT restarted"
    exit 1
  fi
else
  log "retrying build of ${local_head}: no successful build of this commit yet (last successful build: ${last_good:-none})"
fi

# Dependency install: if the changes since the last successful build
# touch package-lock.json, install BEFORE building — the build's
# TypeScript check covers the whole repo, so a dependency the box
# lacks fails the build even when the app code itself is fine. The
# diff base is the last successful build when there is one (a retry
# may need an install the failed run never reached), else the
# pre-pull HEAD, i.e. exactly the pulled change range.
install_base="$last_good"
if [ -z "$install_base" ] || ! git rev-parse --verify --quiet "${install_base}^{commit}" >/dev/null 2>&1; then
  install_base="$local_head"
fi
if [ -n "$(git diff --name-only "$install_base" "$target_head" -- package-lock.json)" ]; then
  log "package-lock.json changed (${install_base} -> ${target_head}); running npm install"
  if ! npm install --no-audit --no-fund >>"$LOG_FILE" 2>&1; then
    log "ERROR: npm install FAILED (${target_head}); running app NOT restarted"
    exit 1
  fi
  log "npm install ok (${target_head})"
fi

log "build started (${target_head})"
if ! npm run build >>"$LOG_FILE" 2>&1; then
  log "ERROR: build FAILED (${target_head}); running app NOT restarted"
  exit 1
fi
log "build ok (${target_head})"
printf '%s\n' "$target_head" >"$LAST_GOOD_FILE"

# Restart — only ever reached after a successful build. pkill matches the
# next-server process itself (the npm wrapper alone is not the server);
# tolerate "no process matched". Then WAIT until the old server is really
# gone and port 3000 is free before starting the new one: a fixed sleep
# lost this race on the first live run (new server EADDRINUSE, old server
# finished dying right after, site down). Poll 1s for up to ~15s; if the
# process is still alive after ~8s, escalate to SIGKILL; if anything
# still holds the port at the deadline, log an error and exit WITHOUT
# starting — a human needs to look.
pkill -f next-server || true
port_free=""
waited=0
while [ "$waited" -lt 15 ]; do
  if ! pgrep -f next-server >/dev/null 2>&1 && ! curl -s -o /dev/null --max-time 2 http://127.0.0.1:3000/ 2>/dev/null; then
    port_free=1
    break
  fi
  if [ "$waited" -eq 8 ]; then
    log "old next-server still alive 8s after SIGTERM; escalating to SIGKILL"
    pkill -9 -f next-server || true
  fi
  sleep 1
  waited=$((waited + 1))
done
if [ -z "$port_free" ]; then
  log "ERROR: port 3000 still held 15s after stopping the old server (${remote_head}); new server NOT started"
  exit 1
fi
# 9>&- closes the deploy lock fd for the launch — and, through
# setsid's fork, for the app itself: the app must never inherit fd 9,
# or it holds the deploy lock for life (see the fd-inheritance warning
# at the lock above).
if ! setsid --fork npm start >>"$LOG_FILE" 2>&1 9>&-; then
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
  # Auth-origin smoke check (see scripts/check-auth-origin.sh): Google
  # sign-in must send people to Google with the public site as its return
  # address. Run via bash so the check works even if the pulled file lost
  # its executable bit. A failure is a loud log line only — never a
  # rollback of a deploy that already passed its health check.
  if ! bash "$APP_DIR/scripts/check-auth-origin.sh" https://mygotoday.com >>"$LOG_FILE" 2>&1; then
    log "AUTH CHECK FAILED: Google sign-in is not pointing at the public site address (see the check output above)"
  fi
  exit 0
fi

log "ERROR: deployed ${remote_head} but health check never returned ok:true"
exit 1
