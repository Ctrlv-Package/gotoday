import {test} from "node:test";
import assert from "node:assert/strict";
import {REPORT_CLOSEOUT_SQL,closeOutReports} from "../lib/ingestion/persist";
import {db} from "../lib/db";

// Report auto-closeout (chunk 4, Jan 1, 2027): PR #139 made a listing report settle itself
// when its event's source next runs. What it could never reach — a report on an event whose
// date has passed, and a report whose listing was deleted out from under it (event_reports
// has no foreign key, on purpose) — sat in the admin list forever, waiting for a dismiss
// click. These tests pin the closeout that replaced the click: past-date reports dismiss
// themselves ("resolved"), reports about gone listings close "inconclusive", and nothing
// else about a report changes — above all, closing a report never touches a listing.

test("a past-date listing report dismisses itself, keyed on the listing's own date",()=>{
 assert.match(REPORT_CLOSEOUT_SQL.pastListing,/from events e/);
 assert.match(REPORT_CLOSEOUT_SQL.pastListing,/e\.local_date<current_date/);
 assert.match(REPORT_CLOSEOUT_SQL.pastListing,/status='resolved'/);
 assert.match(REPORT_CLOSEOUT_SQL.pastListing,/r\.status='open'/);
});
test("a past-date community report dismisses itself — but never a repeating event, whose start_date is only its first date",()=>{
 assert.match(REPORT_CLOSEOUT_SQL.pastCommunity,/from community_events c/);
 assert.match(REPORT_CLOSEOUT_SQL.pastCommunity,/c\.start_date<current_date/);
 assert.match(REPORT_CLOSEOUT_SQL.pastCommunity,/c\.repeat is null/);
 assert.match(REPORT_CLOSEOUT_SQL.pastCommunity,/status='resolved'/);
});
test("a report whose listing no longer exists closes inconclusive — the word the per-source resolution uses for that case",()=>{
 assert.match(REPORT_CLOSEOUT_SQL.orphanListing,/not exists\(select 1 from events e where e\.id=r\.event_id\)/);
 assert.match(REPORT_CLOSEOUT_SQL.orphanListing,/status='inconclusive'/);
 assert.match(REPORT_CLOSEOUT_SQL.orphanCommunity,/not exists\(select 1 from community_events c where c\.id=r\.event_id\)/);
 assert.match(REPORT_CLOSEOUT_SQL.orphanCommunity,/status='inconclusive'/);
});
test("every closeout statement only ever touches open reports, and records when and why",()=>{
 for(const sql of Object.values(REPORT_CLOSEOUT_SQL)){
  assert.match(sql,/^update event_reports /);
  assert.match(sql,/status='open'/);
  assert.match(sql,/resolved_at=now\(\)/);
  assert.match(sql,/resolution='/);
 }
});

test("the closeout runs all four statements and reports what it closed",async()=>{
 const orig=(db as any).query;const seen:string[]=[];
 const counts=[2,1,3,0];let i=0;
 (db as any).query=async(sql:string)=>{seen.push(sql);return{rows:[],rowCount:counts[i++]}};
 try{
  assert.deepEqual(await closeOutReports(),{pastDate:3,orphaned:3});
  assert.deepEqual(seen,[REPORT_CLOSEOUT_SQL.pastListing,REPORT_CLOSEOUT_SQL.pastCommunity,REPORT_CLOSEOUT_SQL.orphanListing,REPORT_CLOSEOUT_SQL.orphanCommunity]);
 }finally{(db as any).query=orig}
});
test("a failing statement closes nothing, stops nothing, and never throws — a closeout must not fail ingestion",async()=>{
 const orig=(db as any).query;
 (db as any).query=async()=>{throw new Error("db down")};
 try{
  assert.deepEqual(await closeOutReports(),{pastDate:0,orphaned:0});
 }finally{(db as any).query=orig}
});
