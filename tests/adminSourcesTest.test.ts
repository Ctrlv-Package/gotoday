import {test} from "node:test";
import assert from "node:assert/strict";
import {NextRequest} from "next/server";
import {db} from "../lib/db";
import {POST} from "../app/api/admin/sources/route";

// Chunk 7: discovery pre-tests every source candidate with test + dryRun — the site's own fetcher
// runs the next 14 days and reports pass/fail, and NOTHING is saved, so a candidate list arrives
// pre-tested and the human step stays the one save. These tests pin that split against the ical
// platform (a plain fetch, stubbed here): dryRun returns the sample with zero writes to
// source_configs; the same body without dryRun saves; a failing feed is a 422 either way.
const SECRET="chunk7-test-secret";
const NAME="Chunk7 Test Calendar";
const day=(offset:number)=>{const d=new Date();d.setUTCDate(d.getUTCDate()+offset);return d.toISOString().slice(0,10).replace(/-/g,"")};
const ICS=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//chunk7//EN","BEGIN:VEVENT","UID:chunk7-1","DTSTAMP:20260101T000000Z",
 `DTSTART:${day(3)}T150000`,`DTEND:${day(3)}T160000`,"SUMMARY:Chunk Seven Test Parade","LOCATION:Test Hall","END:VEVENT","END:VCALENDAR"].join("\r\n");
const okFetch=async()=>new Response(ICS,{status:200,headers:{"content-type":"text/calendar"}});
const failFetch=async()=>new Response("nope",{status:404});

async function call(body:any,fetchImpl:any){
 const origQuery=(db as any).query,origFetch=globalThis.fetch,origSecret=process.env.INGESTION_SECRET;
 process.env.INGESTION_SECRET = SECRET;
 const queries:{sql:string;params:any[]}[]=[];
 (db as any).query=async(sql:string,params?:any[])=>{queries.push({sql:String(sql),params:params||[]});return{rows:[],rowCount:0}};
 globalThis.fetch=fetchImpl;
 try{
  const req=new NextRequest("http://localhost/api/admin/sources",{method:"POST",
   headers:{authorization:`Bearer ${SECRET}`,"content-type":"application/json"},body:JSON.stringify(body)});
  const res=await POST(req);
  return{status:res.status,json:await res.json(),queries};
 }finally{(db as any).query=origQuery;globalThis.fetch=origFetch;process.env.INGESTION_SECRET = origSecret;}
}
const BODY={name:NAME,platform:"ical",params:{url:"https://example.com/cal.ics",city:"Sunrise, FL"},test:true};
const writes=(qs:{sql:string;params:any[]}[])=>qs.filter(q=>/insert into source_configs/.test(q.sql)&&q.params?.[0]===NAME);

test("dryRun test: the fetcher runs, the sample comes back, and nothing is saved",async()=>{
 const r=await call({...BODY,dryRun:true},okFetch);
 assert.equal(r.status,200);
 assert.equal(r.json.ok,true);
 assert.equal(r.json.tested,true);
 assert.equal(r.json.dryRun,true);
 assert.equal(r.json.sample.count,1);
 assert.equal(r.json.sample.first[0].title,"Chunk Seven Test Parade");
 assert.equal(writes(r.queries).length,0);
 assert.equal(r.queries.filter(q=>/source_configs/.test(q.sql)).length,0);
});

test("the same test without dryRun saves the source (the one click stays the add)",async()=>{
 const r=await call(BODY,okFetch);
 assert.equal(r.status,200);
 assert.equal(r.json.saved,NAME);
 assert.equal(r.json.sample.count,1);
 assert.ok(writes(r.queries).some(q=>/do update/.test(q.sql)),"the save upsert ran");
});

test("dryRun with a failing feed: 422, and still nothing is saved",async()=>{
 const r=await call({...BODY,dryRun:true},failFetch);
 assert.equal(r.status,422);
 assert.match(String(r.json.error),/Test fetch failed/);
 assert.equal(writes(r.queries).length,0);
});
