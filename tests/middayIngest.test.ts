import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {isMiddayIngest,MIDDAY_CRON_SCHEDULE} from "../lib/ingestion/midday";

// The midday ingest run: a second daily pass over the website sources, no extra AI reads.
const headers=(schedule?:string)=>new Headers(schedule?{"x-vercel-cron-schedule":schedule}: {});
const params=(q:string)=>new URLSearchParams(q);

test("the 18:00 UTC Vercel cron is a midday run, the 10:00 UTC one is not",()=>{
 assert.equal(MIDDAY_CRON_SCHEDULE,"0 18 * * *");
 assert.equal(isMiddayIngest(params(""),headers("0 18 * * *")),true);
 assert.equal(isMiddayIngest(params(""),headers("0 10 * * *")),false);
 assert.equal(isMiddayIngest(params(""),headers()),false);
});

test("?midday=1 forces a midday run (manual run, or a non-Vercel scheduler such as Hetzner cron)",()=>{
 assert.equal(isMiddayIngest(params("midday=1"),headers()),true);
 assert.equal(isMiddayIngest(params("midday=1"),headers("0 10 * * *")),true);
 assert.equal(isMiddayIngest(params("midday=0"),headers()),false);
 assert.equal(isMiddayIngest(params("midday="),headers()),false);
});

test("vercel.json schedules both daily ingest crons on the same path, morning and midday",()=>{
 const cfg=JSON.parse(readFileSync(new URL("../vercel.json",import.meta.url),"utf8"));
 const ingest=cfg.crons.filter((c:any)=>c.path==="/api/ingest");
 assert.deepEqual(ingest.map((c:any)=>c.schedule).sort(),["0 10 * * *","0 18 * * *"]);
 // 18:00 UTC is 1pm EST / 2pm EDT: a noon announcement is picked up the same afternoon.
 assert.ok(ingest.some((c:any)=>c.schedule===MIDDAY_CRON_SCHEDULE));
});
