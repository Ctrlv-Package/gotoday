import {test} from "node:test";
import assert from "node:assert/strict";
import {STALE_SWEEP_SQL,staleSweepAllowed} from "../lib/ingestion/persist";
import {captionOnly,fallbackForUnread} from "../lib/sources/instagram";

// The stale-sweep fix (Pedro, Dec 30, 2026): Christmas Wonderland (db-11033470) ran to
// Jan 3, but on Dec 30 the Gemini reader's daily quota ran out, a listing page
// "read" as one caption-scraped record, the run counted as a success, and the
// post-run stale sweep switched the fair's listings off — its page showed
// "Event unavailable" while the fair was still on. Three rules, all general:
// a row whose run has not ended is never staled by a missed check-in, a partial
// read never sweeps, and a listing page is never caption-scraped.

test("the sweep never stales a row whose run has not ended",()=>{
 assert.match(STALE_SWEEP_SQL,/end_at is not null and end_at >= \$2/);
 assert.match(STALE_SWEEP_SQL,/last_verified_at < \$2/);
});

test("the sweep is skipped when a run re-verified fewer than half the source's active rows",()=>{
 assert.equal(staleSweepAllowed(1,40),false);   // the Dec 30 shape: one scraped record, dozens live
 assert.equal(staleSweepAllowed(19,40),false);
 assert.equal(staleSweepAllowed(20,40),true);   // half or more: a healthy read sweeps as before
 assert.equal(staleSweepAllowed(40,40),true);
 assert.equal(staleSweepAllowed(0,40),false);   // nothing accepted never sweeps
});

test("small sources may still shrink: the completeness gate keeps the zero-guard's floor",()=>{
 assert.equal(staleSweepAllowed(1,3),true);
 assert.equal(staleSweepAllowed(2,3),true);
 assert.equal(staleSweepAllowed(1,4),false);   // 4 active rows, 1 re-verified: degraded
});

const pagePost=(over:any={}):any=>({id:"page3:x",caption:"Fall Festival\nSaturday, Dec 20 · 4-8pm\nFun for everyone.",media_type:"TEXT",permalink:"https://example.com/events",timestamp:"2026-12-19T12:00:00Z",...over});

test("a listing-page read no reader could complete throws instead of returning the caption scrape",()=>{
 assert.throws(()=>fallbackForUnread(true,null,()=>captionOnly(pagePost())),/listing page cannot be caption-read/);
});

test("a single post still falls back to its caption, and an earlier reading always wins",()=>{
 const scraped=fallbackForUnread(false,null,()=>captionOnly(pagePost()));
 assert.equal(scraped.length,1);
 const prev=[{title:"Earlier Reading",date:"2026-12-20"}] as any;
 assert.deepEqual(fallbackForUnread(true,prev,()=>captionOnly(pagePost())),prev);
 assert.deepEqual(fallbackForUnread(false,prev,()=>captionOnly(pagePost())),prev);
});

import {readPageText} from "../lib/sources/instagram";
import {db} from "../lib/db";

test("readPageText: when every configured reader fails, a listing page read throws (no caption scrape)",async()=>{
 const saved={g:process.env.GEMINI_API_KEY,a:process.env.ANTHROPIC_API_KEY,f:process.env.AI_PAID_FALLBACK};
 process.env.GEMINI_API_KEY="test-key";process.env.ANTHROPIC_API_KEY="test-key";delete process.env.AI_PAID_FALLBACK;
 const realFetch=globalThis.fetch,realQuery=(db as any).query;
 (db as any).query=async()=>({rows:[]});
 globalThis.fetch=(async(url:string)=>{
  const u=String(url);
  if(u.includes("generativelanguage.googleapis.com"))return{ok:false,status:400,json:async()=>({error:{message:"API key not valid"}})} as any;
  if(u.includes("api.anthropic.com"))return{ok:false,status:400,json:async()=>({error:{message:"Your credit balance is too low"}})} as any;
  return{ok:false,status:404,json:async()=>({})} as any;
 }) as any;
 try{
  await assert.rejects(readPageText("Fall Festival\nSaturday, December 20, 2026 · 4-8pm\nFun for everyone.","https://example.com/events","Example Hall","Miami, FL"),/listing page cannot be caption-read/);
 }finally{
  globalThis.fetch=realFetch;(db as any).query=realQuery;
  if(saved.g===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=saved.g;
  if(saved.a===undefined)delete process.env.ANTHROPIC_API_KEY;else process.env.ANTHROPIC_API_KEY=saved.a;
  if(saved.f===undefined)delete process.env.AI_PAID_FALLBACK;else process.env.AI_PAID_FALLBACK=saved.f;
 }
});
