import test from "node:test";
import assert from "node:assert/strict";
import {db} from "../lib/db";
import {emailSignin, hashPassword} from "../lib/auth";

// Session-adjacent logic in lib/auth.ts beyond password hashing: the
// emailSignin lockout ladder (5 strikes, 15 minutes), the Google-only
// account message, the attempt reset on a correct password, and the
// unverified-account resend path. The database is an in-memory stub in the
// house style; the paths exercised here never reach startSession, so no
// cookie jar is needed.

type Query = {sql: string; params: any[]};
function stubDb(user: any) {
  const orig = (db as any).query;
  const queries: Query[] = [];
  (db as any).query = async (sql: string, params: any[] = []) => {
    const s = String(sql);
    queries.push({sql: s, params});
    if (s.includes("locked_until from users where email=$1")) return {rows: user ? [user] : []};
    if (s.includes("insert into rate_limits")) return {rows: [{count: 1, window_start: new Date()}]};
    return {rows: [], rowCount: 0};
  };
  return {queries, restore() {(db as any).query = orig;}};
}

const user = async (over: any = {}) => ({
  id: 7,
  password_hash: await hashPassword("correct horse"),
  email_verified_at: "2027-01-01T00:00:00.000Z",
  failed_attempts: 0,
  locked_until: null,
  ...over,
});

test("emailSignin rejects a malformed address before touching the database", async () => {
  const {queries, restore} = stubDb(null);
  try {
    const out: any = await emailSignin("https://mygotoday.com", "not-an-email", "whatever-123");
    assert.equal(out.error, "Incorrect email or password.");
    assert.equal(queries.filter((q) => q.sql.includes("from users where email=$1")).length, 0);
  } finally {restore();}
});

test("emailSignin gives the same generic error for an unknown account", async () => {
  const {restore} = stubDb(null);
  try {
    const out: any = await emailSignin("https://mygotoday.com", "ghost@example.com", "whatever-123");
    assert.equal(out.error, "Incorrect email or password.");
  } finally {restore();}
});

test("a locked account is refused even before its password is checked", async () => {
  const u = await user({locked_until: new Date(Date.now() + 10 * 60_000).toISOString(), failed_attempts: 5});
  const {queries, restore} = stubDb(u);
  try {
    const out: any = await emailSignin("https://mygotoday.com", "ana@example.com", "correct horse");
    assert.match(out.error, /Too many failed attempts/);
    assert.equal(queries.filter((q) => q.sql.startsWith("update users set failed_attempts")).length, 0);
  } finally {restore();}
});

test("a Google-only account is told to continue with Google", async () => {
  const u = await user({password_hash: null});
  const {restore} = stubDb(u);
  try {
    const out: any = await emailSignin("https://mygotoday.com", "ana@example.com", "correct horse");
    assert.equal(out.error, "This account uses Google sign-in. Please continue with Google above.");
  } finally {restore();}
});

test("a wrong password increments the strike count", async () => {
  const u = await user({failed_attempts: 2});
  const {queries, restore} = stubDb(u);
  try {
    const out: any = await emailSignin("https://mygotoday.com", "ana@example.com", "wrong horse");
    assert.equal(out.error, "Incorrect email or password.");
    const inc = queries.find((q) => q.sql.includes("update users set failed_attempts=$1 where id=$2"));
    assert.ok(inc, "expected a strike-count update");
    assert.deepEqual(inc!.params, [3, 7]);
  } finally {restore();}
});

test("the fifth wrong password sets the 15-minute lock", async () => {
  const u = await user({failed_attempts: 4});
  const {queries, restore} = stubDb(u);
  try {
    const out: any = await emailSignin("https://mygotoday.com", "ana@example.com", "wrong horse");
    assert.equal(out.error, "Incorrect email or password.");
    const lock = queries.find((q) => q.sql.includes("locked_until=now()"));
    assert.ok(lock, "expected a lock update");
    assert.deepEqual(lock!.params, [5, 15, 7]);
  } finally {restore();}
});

test("a correct password on an unverified account resets strikes and issues a fresh verification link", async () => {
  const prevKey = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY; // sendEmail must fail closed, so the resend path reports it
  const u = await user({email_verified_at: null, failed_attempts: 3});
  const {queries, restore} = stubDb(u);
  try {
    const out: any = await emailSignin("https://mygotoday.com", "ana@example.com", "correct horse");
    assert.match(out.error, /isn't verified yet/);
    const reset = queries.find((q) => q.sql.includes("update users set failed_attempts=0,locked_until=null"));
    assert.ok(reset, "the strike reset runs before the resend");
    assert.deepEqual(reset!.params, [7]);
    assert.ok(queries.some((q) => q.sql.includes("insert into email_tokens")), "a fresh verification token is issued");
    assert.ok(queries.some((q) => q.sql.includes("delete from email_tokens")), "the previous token is invalidated first");
  } finally {
    restore();
    if (prevKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevKey;
  }
});
