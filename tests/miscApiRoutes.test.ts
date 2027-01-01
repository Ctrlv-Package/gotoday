import test from "node:test";
import assert from "node:assert/strict";
import {NextRequest} from "next/server";
import {db} from "../lib/db";
import {POST as trackPOST} from "../app/api/track/route";
import {GET as geoGET} from "../app/api/geo/route";
import {POST as pushPOST, DELETE as pushDELETE} from "../app/api/push/route";

// The three small public API routes that had no tests at all (§B):
// /api/track (Popular-ranking counter), /api/geo (IP-based location
// fallback) and /api/push (Web Push subscriptions).

type Query = {sql: string; params: any[]};
function stubDb() {
  const orig = (db as any).query;
  const queries: Query[] = [];
  (db as any).query = async (sql: string, params: any[] = []) => {
    const s = String(sql);
    queries.push({sql: s, params});
    if (s.includes("insert into rate_limits")) return {rows: [{count: 1, window_start: new Date()}]};
    return {rows: [], rowCount: 0};
  };
  return {queries, restore() {(db as any).query = orig;}};
}

const jsonReq = (url: string, method: string, body: any, headers: Record<string, string> = {}) =>
  new NextRequest(url, {method, headers: {"content-type": "application/json", ...headers}, body: JSON.stringify(body)});

test("track counts a well-formed share/view and silently ignores anything else", async () => {
  const {queries, restore} = stubDb();
  try {
    const ok = await trackPOST(jsonReq("http://localhost/api/track", "POST", {id: "db-123", action: "share"}));
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), {ok: true});
    const insert = queries.find((q) => q.sql.includes("insert into event_actions"));
    assert.ok(insert, "a valid track call inserts one event_actions row");
    assert.deepEqual(insert!.params, [123, "share"]);

    queries.length = 0;
    for (const bad of [{id: "db-123", action: "click"}, {id: "events/1", action: "view"}, {id: "db-", action: "view"}, {action: "view"}, {}]) {
      const res = await trackPOST(jsonReq("http://localhost/api/track", "POST", bad));
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), {ok: true});
    }
    assert.equal(queries.filter((q) => q.sql.includes("insert into event_actions")).length, 0);
  } finally {restore();}
});

test("geo answers ok:false when the edge sent no usable coordinates", async () => {
  const res = await geoGET(new NextRequest("http://localhost/api/geo"));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {ok: false});
  assert.equal(res.headers.get("cache-control"), "no-store");

  const zero = await geoGET(new NextRequest("http://localhost/api/geo", {
    headers: {"x-vercel-ip-latitude": "0", "x-vercel-ip-longitude": "0", "x-vercel-ip-city": "Null Island"},
  }));
  assert.deepEqual(await zero.json(), {ok: false});
});

test("geo passes the edge's city-level location through, uncached", async () => {
  const res = await geoGET(new NextRequest("http://localhost/api/geo", {
    headers: {
      "x-vercel-ip-latitude": "26.1224",
      "x-vercel-ip-longitude": "-80.1373",
      "x-vercel-ip-city": "Sunrise",
      "x-vercel-ip-country-region": "FL",
      "x-vercel-ip-country": "US",
    },
  }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {ok: true, lat: 26.1224, lng: -80.1373, city: "Sunrise", region: "FL", country: "US"});
  assert.equal(res.headers.get("cache-control"), "no-store");
});

test("push POST refuses a caller with neither a session nor a manage token", async () => {
  const res = await pushPOST(jsonReq("http://localhost/api/push", "POST", {
    subscription: {endpoint: "https://push.example.com/abc", keys: {p256dh: "p", auth: "a"}},
  }));
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), {ok: false, error: "Sign in or open your manage link first."});
});

test("push POST with a manage token still rejects a malformed subscription (400)", async () => {
  const res = await pushPOST(jsonReq("http://localhost/api/push", "POST", {
    manageToken: "a-manage-token",
    subscription: {endpoint: "http://not-https.example.com/abc", keys: {p256dh: "p", auth: "a"}},
  }));
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), {ok: false});
});

test("push DELETE only accepts https endpoints, and deletes by endpoint", async () => {
  const {queries, restore} = stubDb();
  try {
    const bad = await pushDELETE(jsonReq("http://localhost/api/push", "DELETE", {endpoint: "http://example.com/abc"}));
    assert.equal(bad.status, 400);
    assert.deepEqual(await bad.json(), {ok: false});
    assert.equal(queries.filter((q) => q.sql.includes("delete from push_subs")).length, 0);

    const good = await pushDELETE(jsonReq("http://localhost/api/push", "DELETE", {endpoint: "https://push.example.com/abc"}));
    assert.equal(good.status, 200);
    assert.deepEqual(await good.json(), {ok: true});
    const del = queries.find((q) => q.sql.includes("delete from push_subs"));
    assert.ok(del);
    assert.deepEqual(del!.params, ["https://push.example.com/abc"]);
  } finally {restore();}
});
