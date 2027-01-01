import test from "node:test";
import assert from "node:assert/strict";
import {NextRequest} from "next/server";
import * as audit from "../app/api/admin/audit/route";
import * as calendars from "../app/api/admin/calendars/route";
import * as cardfix from "../app/api/admin/cardfix/route";
import * as cardsheet from "../app/api/admin/cardsheet/route";
import * as cleanup from "../app/api/admin/cleanup/route";
import * as community from "../app/api/admin/community/route";
import * as find from "../app/api/admin/find/route";
import * as health from "../app/api/admin/health/route";
import * as images from "../app/api/admin/images/route";
import * as ingestionReport from "../app/api/admin/ingestion-report/route";
import * as phototopics from "../app/api/admin/phototopics/route";
import * as places from "../app/api/admin/places/route";
import * as placesIngest from "../app/api/admin/places-ingest/route";
import * as quarantine from "../app/api/admin/quarantine/route";
import * as readpage from "../app/api/admin/readpage/route";
import * as regeo from "../app/api/admin/regeo/route";
import * as reports from "../app/api/admin/reports/route";
import * as reread from "../app/api/admin/reread/route";
import * as sources from "../app/api/admin/sources/route";
import * as stock from "../app/api/admin/stock/route";

// Every admin route sits behind the same requireAdmin gate (lib/adminAuth).
// Only images and reread had route-level tests; this file pins the gate on
// all 20 route files / 30 handlers, so a future route cannot ship without
// the check and silently answer unauthenticated callers. The gate answers
// before any handler body runs, so no database stub is needed: a denied
// request never reaches a query.

type Handler = (req: NextRequest) => Promise<Response>;
type RouteCase = {name: string; mod: Record<string, unknown>; methods: string[]};
const M = (m: object) => m as unknown as Record<string, unknown>;
const ROUTES: RouteCase[] = [
  {name: "audit", mod: M(audit), methods: ["GET"]},
  {name: "calendars", mod: M(calendars), methods: ["GET"]},
  {name: "cardfix", mod: M(cardfix), methods: ["GET", "POST"]},
  {name: "cardsheet", mod: M(cardsheet), methods: ["GET"]},
  {name: "cleanup", mod: M(cleanup), methods: ["POST"]},
  {name: "community", mod: M(community), methods: ["GET", "POST"]},
  {name: "find", mod: M(find), methods: ["GET"]},
  {name: "health", mod: M(health), methods: ["GET"]},
  {name: "images", mod: M(images), methods: ["GET", "POST"]},
  {name: "ingestion-report", mod: M(ingestionReport), methods: ["GET"]},
  {name: "phototopics", mod: M(phototopics), methods: ["GET", "POST"]},
  {name: "places", mod: M(places), methods: ["GET", "POST"]},
  {name: "places-ingest", mod: M(placesIngest), methods: ["GET", "POST"]},
  {name: "quarantine", mod: M(quarantine), methods: ["GET", "POST"]},
  {name: "readpage", mod: M(readpage), methods: ["GET"]},
  {name: "regeo", mod: M(regeo), methods: ["POST"]},
  {name: "reports", mod: M(reports), methods: ["GET", "POST"]},
  {name: "reread", mod: M(reread), methods: ["POST"]},
  {name: "sources", mod: M(sources), methods: ["GET", "POST"]},
  {name: "stock", mod: M(stock), methods: ["GET", "POST"]},
];

function request(name: string, method: string) {
  const init: {method: string; headers?: Record<string, string>; body?: string} = {method};
  if (method === "POST") {
    init.headers = {"content-type": "application/json"};
    init.body = JSON.stringify({});
  }
  return new NextRequest(`http://localhost/api/admin/${name}`, init);
}

async function withSecret(secret: string | undefined, fn: () => Promise<void>) {
  const prev = process.env.INGESTION_SECRET;
  if (secret === undefined) delete process.env.INGESTION_SECRET;
  else process.env.INGESTION_SECRET = secret;
  try {
    await fn();
  } finally {
    if (prev === undefined) delete process.env.INGESTION_SECRET;
    else process.env.INGESTION_SECRET = prev;
  }
}

test("the gate inventory really is 20 route files and 30 handlers", () => {
  assert.equal(ROUTES.length, 20);
  assert.equal(ROUTES.reduce((n, r) => n + r.methods.length, 0), 30);
  for (const r of ROUTES) {
    for (const method of r.methods) {
      assert.equal(typeof r.mod[method], "function", `${r.name} must export ${method}`);
    }
  }
});

test("every admin handler rejects a request with no Authorization header (401)", async () => {
  await withSecret("test-admin-secret", async () => {
    for (const r of ROUTES) {
      for (const method of r.methods) {
        const handler = r.mod[method] as Handler;
        const res = await handler(request(r.name, method));
        assert.equal(res.status, 401, `${method} /api/admin/${r.name}`);
        assert.deepEqual(await res.json(), {ok: false, error: "Unauthorized"}, `${method} /api/admin/${r.name}`);
      }
    }
  });
});

test("every admin handler rejects a wrong secret (401)", async () => {
  await withSecret("test-admin-secret", async () => {
    for (const r of ROUTES) {
      for (const method of r.methods) {
        const handler = r.mod[method] as Handler;
        const req = request(r.name, method);
        req.headers.set("authorization", "Bearer not-the-secret");
        const res = await handler(req);
        assert.equal(res.status, 401, `${method} /api/admin/${r.name}`);
      }
    }
  });
});

test("with no admin secret configured, the gate says so plainly (503) instead of a misleading 401", async () => {
  await withSecret(undefined, async () => {
    for (const r of ROUTES) {
      for (const method of r.methods) {
        const handler = r.mod[method] as Handler;
        const res = await handler(request(r.name, method));
        assert.equal(res.status, 503, `${method} /api/admin/${r.name}`);
        assert.deepEqual(
          await res.json(),
          {ok: false, error: "Admin is not configured on this server (INGESTION_SECRET is not set)"},
          `${method} /api/admin/${r.name}`,
        );
      }
    }
  });
});
