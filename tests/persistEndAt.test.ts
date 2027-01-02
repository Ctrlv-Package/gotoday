import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {END_AT_UPSERT} from "../lib/ingestion/persist";

// Follow-up to the reread sweep (PR #144): the sweep fills a missing end_at from
// the official page, but a later re-ingest whose reader omits the end time used
// to write that stored end straight back to null — saveEvent's upsert assigned
// end_at unconditionally. The upsert now goes through END_AT_UPSERT, the same
// exported-clause pattern as IMAGE_UPSERT, and these tests pin the clause and
// its use. (The suite's persist tests are stub/string level throughout — see
// tests/reportCloseout.test.ts — there is no live-DB test tier to run the
// upsert against.)
test("the end_at upsert clause is a coalesce: a missing end keeps the stored one, a present end wins",()=>{
 assert.equal(END_AT_UPSERT,"coalesce(excluded.end_at,events.end_at)");
});

test("saveEvent's upsert assigns end_at through the preserving clause, never unconditionally",()=>{
 const src=readFileSync(new URL("../lib/ingestion/persist.ts",import.meta.url),"utf8");
 assert.ok(src.includes("end_at=${END_AT_UPSERT}"),"the upsert must assign end_at via END_AT_UPSERT");
 assert.ok(!src.includes("end_at=excluded.end_at"),"the upsert must not assign end_at unconditionally");
});
