import test from "node:test";
import assert from "node:assert/strict";
import {NextRequest} from "next/server";
import {GET as googleStartRoute} from "../app/api/auth/google/route";
import {GET as googleCallbackRoute} from "../app/api/auth/callback/google/route";
import {googleConfigured, safeNext} from "../lib/auth";
import {isPublicOrigin, publicOrigin} from "../lib/site";

// Google sign-in is the flow that broke for every user on Dec 30, 2026: the
// OAuth redirect_uri was built from the request origin, which behind the
// production proxy is the internal listener (http://localhost:3000), and
// Google rejected it. These tests pin the route-level behaviour that does
// not need Google's pages or a request-scoped cookie jar: the start route's
// not-configured redirect, the callback's error redirect, and the origin
// rules both routes build every URL from.

const KEYS = ["AUTH_GOOGLE_ID", "AUTH_GOOGLE_SECRET", "NEXT_PUBLIC_SITE_URL"] as const;
type EnvPatch = Partial<Record<(typeof KEYS)[number], string | undefined>>;
async function withEnv(patch: EnvPatch, fn: () => Promise<void>) {
  const prev: EnvPatch = {};
  for (const k of KEYS) {
    prev[k] = process.env[k];
    if (patch[k] === undefined) delete process.env[k];
    else process.env[k] = patch[k];
  }
  try {
    await fn();
  } finally {
    for (const k of KEYS) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

test("safeNext only allows same-site paths", () => {
  assert.equal(safeNext("/events/db-123"), "/events/db-123");
  assert.equal(safeNext("/me"), "/me");
  assert.equal(safeNext("/signin?next=/me"), "/signin?next=/me");
  assert.equal(safeNext("https://evil.example.com/me"), "/me");
  assert.equal(safeNext("//evil.example.com/me"), "/me");
  assert.equal(safeNext(""), "/me");
  assert.equal(safeNext(null), "/me");
  assert.equal(safeNext(undefined), "/me");
  assert.equal(safeNext("/has space"), "/me");
});

test("publicOrigin never hands a user the internal listener or a private host", async () => {
  await withEnv({NEXT_PUBLIC_SITE_URL: undefined}, async () => {
    assert.equal(publicOrigin("http://localhost:3000"), "https://mygotoday.com");
    assert.equal(publicOrigin("https://localhost:3000"), "https://mygotoday.com");
    assert.equal(publicOrigin("http://127.0.0.1:3000"), "https://mygotoday.com");
    assert.equal(publicOrigin("http://192.168.1.20"), "https://mygotoday.com");
    assert.equal(publicOrigin("http://10.0.0.5"), "https://mygotoday.com");
    assert.equal(publicOrigin("https://example.com:3000"), "https://mygotoday.com");
    assert.equal(publicOrigin("not a url"), "https://mygotoday.com");
    assert.equal(publicOrigin(null), "https://mygotoday.com");
    // A genuinely public deployment origin (a Vercel preview) is kept.
    assert.equal(publicOrigin("https://gotoday-abc123.vercel.app"), "https://gotoday-abc123.vercel.app");
    assert.equal(publicOrigin("https://www.mygotoday.com"), "https://www.mygotoday.com");
  });
  await withEnv({NEXT_PUBLIC_SITE_URL: "https://preview.example.com/"}, async () => {
    assert.equal(publicOrigin("http://localhost:3000"), "https://preview.example.com");
  });
});

test("isPublicOrigin accepts public https and rejects private or port-3000 origins", () => {
  assert.equal(isPublicOrigin("https://mygotoday.com"), true);
  assert.equal(isPublicOrigin("https://gotoday-abc123.vercel.app"), true);
  assert.equal(isPublicOrigin("http://localhost:3000"), false);
  assert.equal(isPublicOrigin("http://127.0.0.1"), false);
  assert.equal(isPublicOrigin("https://example.com:3000"), false);
  assert.equal(isPublicOrigin("ftp://example.com"), false);
  assert.equal(isPublicOrigin(""), false);
  assert.equal(isPublicOrigin(undefined), false);
});

test("googleConfigured needs both the client id and the secret", async () => {
  await withEnv({AUTH_GOOGLE_ID: "id", AUTH_GOOGLE_SECRET: "secret"}, async () => {
    assert.equal(googleConfigured(), true);
  });
  await withEnv({AUTH_GOOGLE_ID: "id", AUTH_GOOGLE_SECRET: undefined}, async () => {
    assert.equal(googleConfigured(), false);
  });
  await withEnv({AUTH_GOOGLE_ID: undefined, AUTH_GOOGLE_SECRET: "secret"}, async () => {
    assert.equal(googleConfigured(), false);
  });
});

test("the Google start route, when Google is not configured, redirects to the canonical sign-in page", async () => {
  await withEnv({AUTH_GOOGLE_ID: undefined, AUTH_GOOGLE_SECRET: undefined, NEXT_PUBLIC_SITE_URL: undefined}, async () => {
    const req = new NextRequest("http://localhost:3000/api/auth/google?next=/events/db-1");
    const res = await googleStartRoute(req);
    assert.equal(res.status, 307);
    const loc = new URL(res.headers.get("location") || "");
    // The Dec 30 regression: this redirect must be built on the canonical
    // origin even though the request arrived on the internal listener.
    assert.equal(loc.origin, "https://mygotoday.com");
    assert.equal(loc.pathname, "/signin");
    assert.match(loc.searchParams.get("error") || "", /Google sign-in/);
  });
});

test("the Google callback route turns Google's error parameter into a canonical sign-in error", async () => {
  await withEnv({NEXT_PUBLIC_SITE_URL: undefined}, async () => {
    const req = new NextRequest("http://localhost:3000/api/auth/callback/google?error=access_denied");
    const res = await googleCallbackRoute(req);
    assert.equal(res.status, 307);
    const loc = new URL(res.headers.get("location") || "");
    assert.equal(loc.origin, "https://mygotoday.com");
    assert.equal(loc.pathname, "/signin");
    assert.equal(loc.searchParams.get("error"), "Sign-in was cancelled");
  });
});

test("the Google callback route with no code or state redirects to sign-in with an error, never a 500", async () => {
  await withEnv({NEXT_PUBLIC_SITE_URL: undefined}, async () => {
    const req = new NextRequest("http://localhost:3000/api/auth/callback/google");
    const res = await googleCallbackRoute(req);
    assert.equal(res.status, 307);
    const loc = new URL(res.headers.get("location") || "");
    assert.equal(loc.origin, "https://mygotoday.com");
    assert.equal(loc.pathname, "/signin");
    assert.ok(loc.searchParams.get("error"), "an error message is carried back to the sign-in page");
  });
});
