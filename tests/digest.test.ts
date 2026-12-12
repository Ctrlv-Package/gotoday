import {test} from "node:test";
import assert from "node:assert/strict";
import {db} from "../lib/db";
import {buildDigests, sendDigests, type Digest} from "../lib/digest";
import {todayIn, DEFAULT_TZ} from "../lib/time";

// The morning digest must actually reach people: a day when digests were
// built but none were sent used to return {sent: 0} and pass silently.
// Now sendDigests() alerts (log + alert field), /api/digest answers 503, and
// the morning-digest workflow fails the run. The "Remind me next year"
// promise is the followed leg: a followed series' next date inside the
// coming week shows up in the digest, so the follower is told when it lands.

const today = todayIn(DEFAULT_TZ);
const plusDays = (n: number) => {
  const d = new Date(`${today}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const row = (o: any) => ({
  uid: 1, email: "ana@example.com", name: "Ana", id: 11, title: "Fall Festival",
  start_at: `${today}T22:00:00.000Z`, city: "Sunrise", venue: "City Park",
  kind: "saved", local_date: today, ...o,
});

test("buildDigests: a followed series' next date lands in the digest", async () => {
  const orig = (db as any).query;
  const rows = [
    row({}),
    row({uid: 1, id: 12, title: "Fall Festival 2027", kind: "followed", local_date: plusDays(3), start_at: `${plusDays(3)}T22:00:00.000Z`}),
    row({uid: 2, email: "ben@example.com", name: "Ben", id: 13, title: "Light Up the Holidays", kind: "followed", local_date: plusDays(6), start_at: `${plusDays(6)}T23:00:00.000Z`}),
  ];
  (db as any).query = async (sql: string) => {
    if (typeof sql === "string" && sql.includes("join saved_events")) return {rows};
    return {rows: []};
  };
  try {
    const out = await buildDigests();
    assert.equal(out.length, 2);
    const ana = out.find(d => d.to === "ana@example.com")!;
    assert.ok(ana.text.includes("Saved for today:"));
    assert.ok(ana.text.includes("Coming up from events you follow:"));
    assert.ok(ana.text.includes("Fall Festival 2027"));
    assert.ok(ana.text.includes(plusDays(3)));
    // Followed-only: no saved section, but the coming-up date is still told.
    const ben = out.find(d => d.to === "ben@example.com")!;
    assert.equal(ben.subject, "Your followed events are coming up");
    assert.ok(!ben.text.includes("Saved for today:"));
    assert.ok(ben.text.includes("Light Up the Holidays"));
    assert.ok(ben.text.includes(plusDays(6)));
  } finally {
    (db as any).query = orig;
  }
});

const digest = (to: string): Digest => ({to, name: null, subject: "Today", text: "hi", html: "<p>hi</p>"});

test("sendDigests: no webhook configured alerts instead of silently sending zero", async () => {
  const origEnv = process.env.DIGEST_WEBHOOK_URL;
  const origErr = console.error;
  const logged: string[] = [];
  console.error = (...a: any[]) => { logged.push(a.join(" ")); };
  delete process.env.DIGEST_WEBHOOK_URL;
  try {
    const r = await sendDigests([digest("a@example.com"), digest("b@example.com")]);
    assert.equal(r.sent, 0);
    assert.equal(r.skipped, 2);
    assert.equal(r.webhookConfigured, false);
    assert.ok(r.alert?.includes("DIGEST_WEBHOOK_URL is not configured"));
    assert.ok(r.alert?.includes("2 digest(s)"));
    assert.ok(logged.some(l => l.includes("ALERT") && l.includes("DIGEST_WEBHOOK_URL")));
    // Nothing built is a normal quiet day, not an alert.
    const empty = await sendDigests([]);
    assert.equal(empty.alert, null);
    assert.equal(empty.sent, 0);
  } finally {
    if (origEnv === undefined) delete process.env.DIGEST_WEBHOOK_URL; else process.env.DIGEST_WEBHOOK_URL = origEnv;
    console.error = origErr;
  }
});

test("sendDigests: configured webhook counts sends; all-failed posts alert", async () => {
  const origEnv = process.env.DIGEST_WEBHOOK_URL;
  const origFetch = globalThis.fetch;
  const origErr = console.error;
  const logged: string[] = [];
  console.error = (...a: any[]) => { logged.push(a.join(" ")); };
  process.env.DIGEST_WEBHOOK_URL = "https://example.invalid/digest-hook";
  try {
    globalThis.fetch = (async () => ({ok: true})) as any;
    const ok = await sendDigests([digest("a@example.com"), digest("b@example.com")]);
    assert.equal(ok.sent, 2);
    assert.equal(ok.skipped, 0);
    assert.equal(ok.webhookConfigured, true);
    assert.equal(ok.alert, null);

    globalThis.fetch = (async () => { throw new Error("down"); }) as any;
    const down = await sendDigests([digest("a@example.com")]);
    assert.equal(down.sent, 0);
    assert.equal(down.skipped, 1);
    assert.ok(down.alert?.includes("all failed"));
    assert.ok(logged.some(l => l.includes("ALERT")));

    globalThis.fetch = (async () => ({ok: false, status: 500})) as any;
    const bad = await sendDigests([digest("a@example.com")]);
    assert.equal(bad.sent, 0);
    assert.ok(bad.alert?.includes("all failed"));

    // Partial failure still sends some: no zero-send alert.
    let n = 0;
    globalThis.fetch = (async () => ({ok: n++ === 0})) as any;
    const partial = await sendDigests([digest("a@example.com"), digest("b@example.com")]);
    assert.equal(partial.sent, 1);
    assert.equal(partial.skipped, 1);
    assert.equal(partial.alert, null);
  } finally {
    if (origEnv === undefined) delete process.env.DIGEST_WEBHOOK_URL; else process.env.DIGEST_WEBHOOK_URL = origEnv;
    globalThis.fetch = origFetch;
    console.error = origErr;
  }
});
