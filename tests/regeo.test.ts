import {test} from "node:test";
import assert from "node:assert/strict";
import {NextRequest} from "next/server";
import {db} from "../lib/db";
import {drainRegeo} from "../lib/regeo";
import {POST} from "../app/api/admin/regeo/route";

// The regeo steps used to heal one batch per admin call — "call again until 'left' is
// 0", with a human as the loop. drainRegeo is that loop. These tests stub the DB and
// use town keys OpenStreetMap is never asked about (no "Town, ST" shape, so townCenter
// returns null without a lookup), which keeps every run offline and instant.
function installFake(o:{townRows?:any[][],townLeft?:number[],venueLeft?:number}){
 const origQuery=(db as any).query;
 let townSelects=0,townCounts=0;
 (db as any).query=async(sql:string,params?:any[])=>{
  const s=String(sql);
  if(s.startsWith("select key,latitude,longitude from places")){
   const rows=(o.townRows??[])[Math.min(townSelects,(o.townRows??[]).length-1)]??[];townSelects++;
   return{rows};
  }
  if(s.startsWith("select count(*)::int n from places")){
   const n=(o.townLeft??[0])[Math.min(townCounts,(o.townLeft??[0]).length-1)]??0;townCounts++;
   return{rows:[{n}]};
  }
  if(s.includes("count(*)::int n from (select v.id"))return{rows:[{n:o.venueLeft??0}]};
  if(s.includes("venue_id"))return{rows:[]};
  return{rows:[],rowCount:0};
 };
 return{restore(){(db as any).query=origQuery}};
}

test("drainRegeo towns: loops batches until left is 0",async()=>{
 const fake=installFake({townRows:[[{key:"aaa",latitude:1,longitude:2},{key:"bbb",latitude:3,longitude:4}],[]],townLeft:[2,0]});
 try{
  const out=await drainRegeo("towns",60e3);
  assert.equal(out.left,0);
  assert.equal(out.batches,2);
  assert.equal(out.moved,0);
 }finally{fake.restore()}
});

test("drainRegeo towns: the time budget stops a drain whose backlog never shrinks",async()=>{
 const fake=installFake({townRows:[[{key:"aaa",latitude:1,longitude:2}]],townLeft:[5]});
 try{
  const started=Date.now();
  const out=await drainRegeo("towns",30);
  assert.equal(out.left,5);
  assert.ok(out.batches>=2,"expected the loop to run more than one batch before the budget stopped it");
  assert.ok(Date.now()-started<10e3,"the drain must end on its budget, not on the backlog");
 }finally{fake.restore()}
});

test("drainRegeo venues: an empty backlog is one batch and done",async()=>{
 const fake=installFake({venueLeft:0});
 try{
  const out=await drainRegeo("venues",60e3);
  assert.equal(out.batches,1);
  assert.equal(out.left,0);
  assert.equal(out.tried,0);
 }finally{fake.restore()}
});

test("the admin route drains towns in a single call and reports left 0",async()=>{
 const fake=installFake({townRows:[[]],townLeft:[0]});
 const origSecret=process.env.INGESTION_SECRET;
 process.env.INGESTION_SECRET="<redacted>";
 try{
  const req=new NextRequest("http://localhost/api/admin/regeo?step=towns",{method:"POST",
   headers:{authorization:"Bearer <redacted>"}});
  const res=await POST(req);
  const body=await res.json();
  assert.equal(body.ok,true);
  assert.equal(body.step,"towns");
  assert.equal(body.left,0);
 }finally{fake.restore();process.env.INGESTION_SECRET="<redacted>";}
});
