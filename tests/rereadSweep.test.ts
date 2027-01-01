import {test} from "node:test";
import assert from "node:assert/strict";
import {db} from "../lib/db";
import {rereadSweep,REREAD_SWEEP_DAILY_CAP,REREAD_SWEEP_RETRY_DAYS} from "../lib/reread";

// The sweep is the admin one-row re-read as a loop: it takes stored rows missing the
// admission price / "Good to know" note / end time, oldest first, and re-reads them
// under a per-run limit and a rolling-24h cap. These tests stub the DB (same pattern
// as tests/reread.test.ts) and count page fetches, because a row the re-read cannot
// fix must be stamped and skipped WITHOUT a fetch, and the caps must actually bind.
const PAGE=`<html><body><div>Date: 12/12/2026 5:00 PM - 6:15 PM</div><p>Enjoy a holiday concert al fresco.</p></body></html>`;
const eventRow=(id:number,o:any={})=>({id,title:"Symphony in the Park: Holiday Favorites",description:"Enjoy a holiday concert al fresco. NEW LOCATION",
 price_text:null,is_free:false,tags:[],official_url:"https://www.westonfl.org/Home/Components/Calendar/Event/3764/20?curm=12&cury=2026",
 good_to_know:null,start_at:"2026-12-12T22:00:00.000Z",end_at:null,timezone:"America/New_York",
 source:"City of Weston",venue:"Weston Regional Park",...o});
const candidate=(id:number,o:any={})=>({id,title:"Symphony in the Park: Holiday Favorites",description:"Enjoy a holiday concert al fresco.",
 price_text:null,good_to_know:null,end_at:null,venue:"Weston Regional Park",...o});

function installFake(o:{used?:number,candidates?:any[],events?:Record<number,any>,left?:number}){
 const origQuery=(db as any).query,origFetch=globalThis.fetch;
 const stamps:any[][]=[],updates:{sql:string,params:any[]}[]=[];let fetches=0,candidateQueries=0;
 (db as any).query=async(sql:string,params?:any[])=>{
  const s=String(sql);
  if(s.includes("reread_at>now()-interval '24 hours'"))return{rows:[{n:o.used??0}]};
  if(s.includes("order by e.reread_at asc nulls first")){candidateQueries++;return{rows:o.candidates??[]};}
  if(s.startsWith("select count(*)::int n from events e"))return{rows:[{n:o.left??0}]};
  if(s.startsWith("update events set reread_at")){stamps.push(params||[]);return{rowCount:1};}
  if(s.includes("where e.id=$1")){const ev=(o.events||{})[params![0]];return{rows:ev?[ev]:[]};}
  if(s.startsWith("update events set")||s.startsWith("delete from events")){updates.push({sql:s,params:params||[]});return{rowCount:1};}
  return{rows:[]};
 };
 (globalThis as any).fetch=async()=>{fetches++;return new Response(PAGE,{status:200,headers:{"content-type":"text/html"}})};
 return{stamps,updates,fetches:()=>fetches,candidateQueries:()=>candidateQueries,
  restore(){(db as any).query=origQuery;(globalThis as any).fetch=origFetch}};
}

test("sweep re-reads a candidate missing its end time and stamps it",async()=>{
 const fake=installFake({candidates:[candidate(11)],events:{11:eventRow(11)},left:0});
 try{
  const out=await rereadSweep({limit:25,budgetMs:60e3});
  assert.equal(out.checked,1);
  assert.equal(out.read,1);
  assert.equal(out.failed,0);
  assert.deepEqual(fake.stamps,[[11,0]]);
  assert.ok(fake.updates.some(u=>u.sql.includes("set end_at")),"expected the end_at fill from the page re-read");
  assert.equal(fake.fetches(),1);
 }finally{fake.restore()}
});

test("sweep stamps and skips a row a re-read cannot fix, without fetching its page",async()=>{
 // Price, note and end time: the note and end are present, and the missing price is at a
 // venue that is not a known charging one — nothing a re-read could fill.
 const c=candidate(12,{good_to_know:"Registration is required.",end_at:"2026-12-12T23:15:00.000Z",
  title:"Park Concert",description:"Music in the park."});
 const fake=installFake({candidates:[c],events:{},left:0});
 try{
  const out=await rereadSweep({limit:25,budgetMs:60e3});
  assert.equal(out.checked,0);
  assert.equal(out.skipped,1);
  assert.deepEqual(fake.stamps,[[12,0]]);
  assert.equal(fake.fetches(),0);
 }finally{fake.restore()}
});

test("sweep does nothing once the rolling 24h cap is used up",async()=>{
 const fake=installFake({used:REREAD_SWEEP_DAILY_CAP,candidates:[candidate(13)],events:{13:eventRow(13)},left:7});
 try{
  const out=await rereadSweep({limit:25,budgetMs:60e3});
  assert.equal(out.checked,0);
  assert.equal(fake.candidateQueries(),0,"the cap must bind before any candidate is even read");
  assert.equal(fake.fetches(),0);
  assert.equal(out.left,7);
 }finally{fake.restore()}
});

test("sweep respects the per-run limit",async()=>{
 const fake=installFake({candidates:[candidate(21),candidate(22),candidate(23)],
  events:{21:eventRow(21),22:eventRow(22),23:eventRow(23)},left:2});
 try{
  const out=await rereadSweep({limit:1,budgetMs:60e3});
  assert.equal(out.checked,1);
  assert.deepEqual(fake.stamps,[[21,0]]);
 }finally{fake.restore()}
});

test("sweep makes a price-only repair eligible again tomorrow when fields are still missing",async()=>{
 // The price repair returns before the page re-read, so a row that also misses its note
 // and end time is only half healed: its stamp is aged to RETRY-1 days, not zero, so the
 // next sweep inside its listing window comes back for the page re-read.
 const fake=installFake({candidates:[candidate(31,{venue:"Zoo Miami"})],events:{31:eventRow(31,{venue:"Zoo Miami"})},left:1});
 try{
  const out=await rereadSweep({limit:25,budgetMs:60e3});
  assert.equal(out.fixed,1);
  assert.equal(fake.fetches(),0,"the price repair must not fetch the page");
  assert.deepEqual(fake.stamps,[[31,REREAD_SWEEP_RETRY_DAYS-1]]);
 }finally{fake.restore()}
});
