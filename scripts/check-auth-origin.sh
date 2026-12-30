#!/usr/bin/env bash
#
# check-auth-origin.sh — smoke check: Google sign-in must point at the
# site's real public address.
#
# Requests <base>/api/auth/google WITHOUT following redirects and reads
# the Location header. The redirect_uri Google receives must be exactly
# <base>/api/auth/callback/google. On Dec 30, 2026 the app built auth
# URLs from the internal origin behind the production nginx proxy, so
# Google got redirect_uri=https://localhost:3000/api/auth/callback/google
# and rejected EVERY sign-in with "Error 400: redirect_uri_mismatch".
# This check exists so that class of bug can never ship silently again.
#
# Usage: scripts/check-auth-origin.sh [base-url]
#        (default https://mygotoday.com)
#
# Exit codes:
#   0 — redirect_uri is exactly <base>/api/auth/callback/google; OR
#       Google sign-in is not configured on the target (the route
#       bounces to /signin?error=... instead of sending the user to
#       Google) — reported as skipped, no alarm.
#   1 — anything else: localhost, :3000, a private or wrong host in the
#       redirect_uri, an unexpected response, or an unreachable site.
#
# scripts/deploy.sh runs this after every successful deploy (a failure
# there is logged loudly, never rolled back). Run it by hand any time:
#
#   bash scripts/check-auth-origin.sh https://mygotoday.com
#
set -u

BASE="${1:-https://mygotoday.com}"
BASE="${BASE%/}"
EXPECTED="$BASE/api/auth/callback/google"

fail() {
  echo "AUTH ORIGIN CHECK FAILED: $*" >&2
  exit 1
}

headers=$(curl -s -o /dev/null -D - --max-time 20 "$BASE/api/auth/google" 2>/dev/null) \
  || fail "could not reach $BASE/api/auth/google"

location=$(printf '%s\n' "$headers" | tr -d '\r' \
  | sed -n 's/^[Ll][Oo][Cc][Aa][Tt][Ii][Oo][Nn]:[[:space:]]*//p' | head -n 1)
[ -n "$location" ] || fail "$BASE/api/auth/google did not redirect (no Location header)"

case "$location" in
  */signin?error=*)
    echo "auth origin check skipped: Google sign-in is not configured on $BASE"
    exit 0
    ;;
esac

case "$location" in
  https://accounts.google.com/*) ;;
  *) fail "unexpected redirect from /api/auth/google: $location" ;;
esac

encoded=$(printf '%s' "$location" | sed -n 's/.*[?&]redirect_uri=\([^&]*\).*/\1/p')
[ -n "$encoded" ] || fail "no redirect_uri in the Google redirect: $location"

# Compare in both raw percent-encoded and decoded form, so the check does
# not depend on python3 being present just to decode the value.
expected_enc=$(printf '%s' "$EXPECTED" | sed 's/:/%3A/g; s|/|%2F|g')
decoded="$encoded"
if command -v python3 >/dev/null 2>&1; then
  decoded=$(printf '%s' "$encoded" \
    | python3 -c 'import sys,urllib.parse;print(urllib.parse.unquote(sys.stdin.read().strip()))' 2>/dev/null) \
    || decoded="$encoded"
fi

if [ "$decoded" = "$EXPECTED" ] || [ "$encoded" = "$expected_enc" ]; then
  echo "auth origin ok: redirect_uri is $EXPECTED"
  exit 0
fi

fail "redirect_uri is $decoded — expected $EXPECTED"
