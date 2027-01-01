import {test} from "node:test";
import assert from "node:assert/strict";
import {planResolution,selfResolveSource,QUARANTINE_AUTO_REJECT_DAYS} from "../lib/ingestion/selfResolve";
import {db} from "../lib/db";

// Quarantine + flag self-resolution (chunk 3, Jan 1, 2027): what used to wait for a person
// pressing {reapply} in the admin now settles itself inside ingestion. The rules this file
// pins down: a hold whose blocking condition no longer reproduces publishes, a flag that no
// longer reproduces clears, a listing the discovery filter rejects now is deleted — and a
// hold carrying a reason the fixer cannot settle is never blanket-published the way the
// manual reapply did it: it waits, and only ages out to a remembered rejection.

const NOW=new Date("2027-01-01T12:00:00Z");
const daysAgo=(n:number)=>new Date(NOW.getTime()-n*86400e3);
const row=(o:any={})=>({id:1,status:"quarantine",quarantine_reason:"borrowed-image",title:"Fall Festival",description:"Fun for everyone.",tags:[],category:"Local",age_min:null,age_max:null,venue:"Park",source:"Broward County Library",quarantined_at:daysAgo(1),...o});

test("a held borrowed picture publishes with the picture taken off",()=>{
 assert.deepEqual(planResolution(row(),NOW),{action:"publish",clearImage:true,stripFamily:false});
});
test("the same flag on a live row only clears the note — the row was never held",()=>{
 assert.deepEqual(planResolution(row({status:"active"}),NOW),{action:"clear-flag",clearImage:true,stripFamily:false});
});
test("a Family/Kids label with no signal in the listing comes off, then the row publishes",()=>{
 const r=row({quarantine_reason:"family-no-signal",title:"Plant Sale",source:"To Do with Kids Broward · Instagram"});
 assert.deepEqual(planResolution(r,NOW),{action:"publish",clearImage:false,stripFamily:true});
});
test("a Family/Kids label the listing itself backs up now is kept",()=>{
 const r=row({quarantine_reason:"family-no-signal",title:"Kids Plant Sale",source:"To Do with Kids Broward · Instagram"});
 assert.deepEqual(planResolution(r,NOW),{action:"publish",clearImage:false,stripFamily:false});
});
test("a listing the discovery filter rejects now is deleted, held or live",()=>{
 const r=row({quarantine_reason:"announcement",title:"Sold Out",description:""});
 assert.deepEqual(planResolution(r,NOW),{action:"delete"});
 assert.deepEqual(planResolution(row({quarantine_reason:"announcement",title:"Sold Out",description:"",status:"active"}),NOW),{action:"delete"});
});
test("a hold with a reason the fixer can't settle waits — it is not blanket-published",()=>{
 const r=row({quarantine_reason:"announcement",title:"Fall Festival"});
 assert.deepEqual(planResolution(r,NOW),{action:"keep"});
 assert.deepEqual(planResolution(row({quarantine_reason:"some-future-code",title:"Fall Festival"}),NOW),{action:"keep"});
});
test("an unsettleable hold older than the auto-reject age rejects itself",()=>{
 const r=row({quarantine_reason:"announcement",title:"Fall Festival",quarantined_at:daysAgo(QUARANTINE_AUTO_REJECT_DAYS+1)});
 assert.deepEqual(planResolution(r,NOW),{action:"reject"});
 // Exactly at the age is not past it.
 assert.deepEqual(planResolution(row({quarantine_reason:"announcement",title:"Fall Festival",quarantined_at:daysAgo(QUARANTINE_AUTO_REJECT_DAYS)}),NOW),{action:"keep"});
 // No hold stamp, no aging: a row whose stamp never landed is never auto-rejected.
 assert.deepEqual(planResolution(row({quarantine_reason:"announcement",title:"Fall Festival",quarantined_at:null}),NOW),{action:"keep"});
});
test("an unsettleable flag on a live row stays a note, however old — flags never auto-reject",()=>{
 const r=row({status:"active",quarantine_reason:"announcement",title:"Fall Festival",quarantined_at:daysAgo(QUARANTINE_AUTO_REJECT_DAYS+30)});
 assert.deepEqual(planResolution(r,NOW),{action:"keep"});
});
test("a row with no reasons left keeps — there is nothing to settle",()=>{
 assert.deepEqual(planResolution(row({quarantine_reason:""}),NOW),{action:"keep"});
 assert.deepEqual(planResolution(row({quarantine_reason:null}),NOW),{action:"keep"});
});

// ---- The driver, against a stubbed db: the SQL each plan turns into ----

type Cap={sql:string;params:any[]}[];
async function runDriver(rows:any[]){
 const orig=(db as any).query;const captured:Cap=[];
 (db as any).query=async(sql:string,params?:any[])=>{
  if(sql.includes("quarantine_reason is not null"))return{rows};
  if(sql.includes("local_date>=current_date"))return{rows:[]};   // the sweep dry run finds nothing
  captured.push({sql,params:params||[]});
  if(sql.startsWith("delete from events e using"))return{rows:[],rowCount:2};
  return{rows:[],rowCount:1};
 };
 try{return{counts:await selfResolveSource(7,"Test Source"),captured}}
 finally{(db as any).query=orig}
}

test("the driver publishes a fixable hold, clears a fixable flag, rejects an aged unsettleable hold, and leaves a young one",async()=>{
 const rows=[
  row({id:1,status:"quarantine",quarantine_reason:"borrowed-image"}),
  row({id:2,status:"active",quarantine_reason:"family-no-signal",title:"Plant Sale",source:"To Do with Kids Broward · Instagram"}),
  row({id:3,status:"quarantine",quarantine_reason:"announcement",title:"Fall Festival",quarantined_at:daysAgo(QUARANTINE_AUTO_REJECT_DAYS+5)}),
  row({id:4,status:"quarantine",quarantine_reason:"announcement",title:"Fall Festival",quarantined_at:daysAgo(2)}),
 ];
 const {counts,captured}=await runDriver(rows);
 assert.deepEqual(counts,{published:1,flagsCleared:1,removed:0,rejected:2});
 const forId=(frag:string,id:number)=>captured.some(c=>c.sql.includes(frag)&&c.params[0]===id);
 // Held borrowed picture: picture off, then published.
 assert.ok(forId("set image_url=null",1));
 assert.ok(forId("set status='active',quarantine_reason=null,quarantined_at=null",1));
 // Flagged family label: label stripped, then the note cleared.
 assert.ok(captured.some(c=>c.sql.includes("unnest(tags)")&&c.params[0]===2));
 assert.ok(forId("set status='active',quarantine_reason=null,quarantined_at=null",2));
 // Aged hold: title remembered in rejected_titles, then its dates deleted — the admin rejection, verbatim.
 assert.ok(captured.some(c=>c.sql.includes("insert into rejected_titles")&&c.params[0]===3));
 assert.ok(forId("delete from events e using",3));
 // Young unsettleable hold: untouched.
 assert.ok(!captured.some(c=>c.params[0]===4));
});

test("a row that errors mid-resolution never stops the rest, and the step never throws",async()=>{
 const orig=(db as any).query;
 (db as any).query=async(sql:string,params?:any[])=>{
  if(sql.includes("quarantine_reason is not null"))return{rows:[row({id:1}),row({id:2})]};
  if(sql.includes("local_date>=current_date"))return{rows:[]};
  if(params?.[0]===1)throw new Error("boom");
  return{rows:[],rowCount:1};
 };
 try{
  const counts=await selfResolveSource(7,"Test Source");
  assert.deepEqual(counts,{published:1,flagsCleared:0,removed:0,rejected:0});
 }finally{(db as any).query=orig}
});
