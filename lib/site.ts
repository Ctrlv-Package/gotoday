// The site's canonical public address — the only origin user-facing
// absolute URLs may be built from (sign-in links, email links, share and
// manage links, calendar-file URLs).
//
// Why this exists (Dec 30, 2026): the app runs behind the production box's
// nginx reverse proxy, so a request's own origin (req.nextUrl.origin)
// resolves to the internal listener, https://localhost:3000. Building
// user-facing URLs from it broke Google sign-in for every user — Google
// received redirect_uri=https://localhost:3000/api/auth/callback/google
// and rejected it with "Error 400: redirect_uri_mismatch" — and put
// localhost links into verification / password-reset emails and community
// share links. On Vercel the request origin was the public host, which is
// why it worked there and broke with the move to the box.
//
// Resolution order:
//  1. NEXT_PUBLIC_SITE_URL when set — the same config app/layout.tsx and
//     lib/me.ts already use for the site's canonical address.
//  2. The request origin, when it is a genuinely public host — preview
//     deployments and staging on real hostnames keep working untouched.
//  3. https://mygotoday.com — the production default. Needs zero env vars
//     on the box, and matches the redirect URI registered with Google
//     (https://mygotoday.com/api/auth/callback/google).
export const CANONICAL_ORIGIN = "https://mygotoday.com";

// Hosts that must never be handed to a real user: loopback, the usual
// private/LAN ranges, and mDNS names. The internal Next.js listener's
// port (3000) is rejected separately below — a public hostname carrying
// it is the proxy leaking the internal address, not a real deployment.
const PRIVATE_HOST = /^(localhost|[^.]\.local|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|::1)$/;

/** True when an origin is a public http(s) address a real user can be sent to. */
export function isPublicOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false;
  try {
    const u = new URL(origin);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    if (PRIVATE_HOST.test(u.hostname)) return false;
    if (u.port === "3000") return false;
    return true;
  } catch {
    return false;
  }
}

/** The origin to build user-facing absolute URLs from. See the header comment. */
export function publicOrigin(requestOrigin?: string | null): string {
  const env = (process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/+$/, "");
  if (env) return env;
  if (isPublicOrigin(requestOrigin)) return new URL(requestOrigin!).origin;
  return CANONICAL_ORIGIN;
}
