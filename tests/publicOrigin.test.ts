import test from "node:test";
import assert from "node:assert/strict";
import {CANONICAL_ORIGIN, isPublicOrigin, publicOrigin} from "../lib/site";

// NEXT_PUBLIC_SITE_URL is read at call time, so each case can set it.
function withEnv(value: string | undefined, fn: () => void) {
  const old = process.env.NEXT_PUBLIC_SITE_URL;
  if (value === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
  else process.env.NEXT_PUBLIC_SITE_URL = value;
  try { fn(); } finally {
    if (old === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
    else process.env.NEXT_PUBLIC_SITE_URL = old;
  }
}

test("the env override wins over any request origin", () => {
  withEnv("https://www.mygotoday.com", () => {
    assert.equal(publicOrigin("https://localhost:3000"), "https://www.mygotoday.com");
    assert.equal(publicOrigin("https://preview.example.com"), "https://www.mygotoday.com");
    assert.equal(publicOrigin(undefined), "https://www.mygotoday.com");
  });
  withEnv("https://www.mygotoday.com/", () => {
    assert.equal(publicOrigin("https://localhost:3000"), "https://www.mygotoday.com", "trailing slash is trimmed");
  });
});

test("an internal request origin falls back to the canonical site (the Dec 30 bug)", () => {
  withEnv(undefined, () => {
    assert.equal(publicOrigin("https://localhost:3000"), CANONICAL_ORIGIN);
    assert.equal(publicOrigin("http://localhost:3000"), CANONICAL_ORIGIN);
    assert.equal(publicOrigin("http://127.0.0.1:3000"), CANONICAL_ORIGIN);
    assert.equal(publicOrigin("http://192.168.1.20:3000"), CANONICAL_ORIGIN);
    assert.equal(publicOrigin("https://staging.example.com:3000"), CANONICAL_ORIGIN, "the internal listener's port is never public");
    assert.equal(CANONICAL_ORIGIN, "https://mygotoday.com", "the default is the address Google has registered");
  });
});

test("a public request origin is respected, so previews keep working", () => {
  withEnv(undefined, () => {
    assert.equal(publicOrigin("https://gotoday-git-preview.vercel.app"), "https://gotoday-git-preview.vercel.app");
    assert.equal(publicOrigin("https://www.mygotoday.com"), "https://www.mygotoday.com");
    assert.equal(publicOrigin("https://mygotoday.com/some/path?x=1"), "https://mygotoday.com", "only the origin is kept");
  });
});

test("a missing or unparsable origin falls back to the canonical site", () => {
  withEnv(undefined, () => {
    assert.equal(publicOrigin(undefined), CANONICAL_ORIGIN);
    assert.equal(publicOrigin(null), CANONICAL_ORIGIN);
    assert.equal(publicOrigin(""), CANONICAL_ORIGIN);
    assert.equal(publicOrigin("not a url"), CANONICAL_ORIGIN);
  });
});

test("isPublicOrigin classifies hosts", () => {
  assert.equal(isPublicOrigin("https://mygotoday.com"), true);
  assert.equal(isPublicOrigin("https://localhost:3000"), false);
  assert.equal(isPublicOrigin("http://10.0.0.5:8080"), false);
  assert.equal(isPublicOrigin("ftp://example.com"), false);
  assert.equal(isPublicOrigin(undefined), false);
});
