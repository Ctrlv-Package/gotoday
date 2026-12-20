import {test} from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {db} from "../lib/db";
import {imageKey,storePhotoFromUrl,lastPhotoStoreError,purgeImages} from "../lib/images";
import {backfillEventPhotos,backfillTargets,healRecordPhoto,MAX_PHOTO_HEALS_PER_SOURCE,DOTD_FLYER_URL,DOGFEST_SEED_PATH} from "../lib/photoBackfill";
import {IMAGE_UPSERT} from "../lib/ingestion/persist";
import {fillFromCopies} from "../lib/copies";

// Automatic photo repair: two past events (Day of the Dead db-2937838, Weston Dog Fest
// db-350077) never stored a real photo, so their pages and Remind-me cards show library
// substitutes. The morning ingest now stores the flyers itself — small WebP copies on
// the normal path (no "admin:" marker, normal 90-day purge) — and heals website
// sources' external photos as they are read. No admin page, no secret, no manual step.
const SITE="https://www.mygotoday.com";
const SEED_URL=`${SITE}${DOGFEST_SEED_PATH}`;

const portrait=()=>sharp({create:{width:663,height:1024,channels:3,background:{r:220,g:110,b:30}}}).jpeg().toBuffer();
const square=()=>sharp({create:{width:1248,height:1248,channels:3,background:{r:90,g:40,b:140}}}).jpeg().toBuffer();

test("storePhotoFromUrl stores the portrait flyer whole at the Instagram-copy size, filed under its origin URL",async()=>{
 const origQuery=(db as any).query,origFetch=globalThis.fetch;
 const inserts:any[]=[];
 (db as any).query=async(sql:string,params?:any[])=>{
  if(typeof sql==="string"&&sql.includes("insert into images")){inserts.push(params||[]);return{rowCount:1}}
  return{rows:[],rowCount:0};
 };
 (globalThis as any).fetch=async()=>new Response(await portrait(),{status:200,headers:{"content-type":"image/jpeg"}});
 try{
  const key=await storePhotoFromUrl(DOTD_FLYER_URL);
  assert.equal(key,`/img/${imageKey(DOTD_FLYER_URL)}`);
  assert.equal(inserts.length,1);
  const stored=inserts[0][1] as Buffer;
  const meta=await sharp(stored).metadata();
  // Whole, at the small-copy profile: the 663x1024 flyer is not enlarged or cropped.
  assert.equal(meta.width,663);
  assert.equal(meta.height,1024);
  assert.equal(meta.format,"webp");
  // Normal path: filed under the origin URL, with no "admin:" marker — so the
  // normal 90-day purge rule applies instead of the admin exemption.
  assert.equal(inserts[0][3],DOTD_FLYER_URL);
  assert.ok(!String(inserts[0][3]).startsWith("admin:"));
 }finally{(db as any).query=origQuery;(globalThis as any).fetch=origFetch}
});

test("storePhotoFromUrl shrinks the square flyer to 800x800 and reuses its key on a second store",async()=>{
 const origQuery=(db as any).query,origFetch=globalThis.fetch;
 let fetches=0;const inserts:any[]=[];
 (db as any).query=async(sql:string,params?:any[])=>{
  if(typeof sql==="string"&&sql.includes("select 1 from images where key=$1"))return{rowCount:inserts.length?1:0,rows:inserts.length?[{1:1}]:[]};
  if(typeof sql==="string"&&sql.includes("insert into images")){inserts.push(params||[]);return{rowCount:1}}
  return{rows:[],rowCount:0};
 };
 (globalThis as any).fetch=async()=>{fetches++;return new Response(await square(),{status:200,headers:{"content-type":"image/jpeg"}})};
 try{
  const first=await storePhotoFromUrl(SEED_URL);
  const second=await storePhotoFromUrl(SEED_URL);
  assert.equal(first,second);
  assert.equal(fetches,1);
  assert.equal(inserts.length,1);
  const meta=await sharp(inserts[0][1] as Buffer).metadata();
  assert.equal(meta.width,800);
  assert.equal(meta.height,800);
 }finally{(db as any).query=origQuery;(globalThis as any).fetch=origFetch}
});

test("storePhotoFromUrl rejects an unreachable URL, a tiny file, and a non-photo",async()=>{
 const origQuery=(db as any).query,origFetch=globalThis.fetch;
 (db as any).query=async()=>({rows:[],rowCount:0});
 try{
  (globalThis as any).fetch=async()=>new Response("gone",{status:404});
  assert.equal(await storePhotoFromUrl("https://example.com/gone.jpg"),undefined);
  assert.match(lastPhotoStoreError,/HTTP 404/);
  (globalThis as any).fetch=async()=>new Response(Buffer.alloc(100),{status:200,headers:{"content-type":"image/jpeg"}});
  assert.equal(await storePhotoFromUrl("https://example.com/small.jpg"),undefined);
  assert.match(lastPhotoStoreError,/did not return a photo/);
  (globalThis as any).fetch=async()=>new Response(`<html>${"x".repeat(3000)}</html>`,{status:200,headers:{"content-type":"text/html"}});
  assert.equal(await storePhotoFromUrl("https://example.com/page.html"),undefined);
  assert.match(lastPhotoStoreError,/not a readable photo/);
 }finally{(db as any).query=origQuery;(globalThis as any).fetch=origFetch}
});

// --- one-time backfill -------------------------------------------------------

type FakeDb={events:Map<number,{image_url:string|null}>;images:Map<string,{source_url:string}>;backfills:Set<number>};
function fakeDb():{fake:FakeDb;fetchCalls:{n:number};restore:()=>void}{
 const origQuery=(db as any).query,origFetch=globalThis.fetch;
 const fake:FakeDb={events:new Map([[2937838,{image_url:null}],[350077,{image_url:null}]]),images:new Map(),backfills:new Set()};
 const fetchCalls={n:0};
 (db as any).query=async(sql:string,params?:any[])=>{
  if(typeof sql==="string"&&sql.includes("create table if not exists"))return{};
  if(typeof sql==="string"&&sql.includes("from photo_backfills where event_id=$1"))return{rows:fake.backfills.has(params![0])?[{event_id:params![0]}]:[]};
  if(typeof sql==="string"&&sql.includes("from events where id=$1")){const r=fake.events.get(params![0]);return{rows:r?[{id:params![0],image_url:r.image_url}]:[]}}
  if(typeof sql==="string"&&sql.includes("select 1 from images where key=$1"))return{rowCount:fake.images.has(params![0])?1:0,rows:fake.images.has(params![0])?[{1:1}]:[]};
  if(typeof sql==="string"&&sql.includes("insert into images")){fake.images.set(params![0],{source_url:params![3]});return{rowCount:1}}
  if(typeof sql==="string"&&sql.startsWith("update events set image_url=")){const r=fake.events.get(params![1]);if(r)r.image_url=params![0];return{rows:[{id:params![1]}]}}
  if(typeof sql==="string"&&sql.includes("insert into photo_backfills")){fake.backfills.add(params![0]);return{rowCount:1}}
  return{rows:[]};
 };
 (globalThis as any).fetch=async(url:string)=>{
  fetchCalls.n++;
  if(String(url).includes("goriverwalk.com"))return new Response(await portrait(),{status:200,headers:{"content-type":"image/jpeg"}});
  if(String(url).includes("seed-photos"))return new Response(await square(),{status:200,headers:{"content-type":"image/jpeg"}});
  return new Response("nope",{status:404});
 };
 return{fake,fetchCalls,restore:()=>{(db as any).query=origQuery;(globalThis as any).fetch=origFetch}};
}

test("backfill targets are the two known events and their real flyer sources",()=>{
 const t=backfillTargets(SITE);
 assert.deepEqual(t,[
  {eventId:2937838,imageUrl:DOTD_FLYER_URL},
  {eventId:350077,imageUrl:SEED_URL},
 ]);
});

test("backfillEventPhotos fixes both photo-less events and then goes quiet",async()=>{
 const {fake,fetchCalls,restore}=fakeDb();
 try{
  const first=await backfillEventPhotos(SITE);
  assert.deepEqual(first,{fixed:2,skipped:0,failed:0});
  assert.equal(fake.events.get(2937838)?.image_url,`/img/${imageKey(DOTD_FLYER_URL)}`);
  assert.equal(fake.events.get(350077)?.image_url,`/img/${imageKey(SEED_URL)}`);
  assert.equal(fake.backfills.size,2);
  // Both stored on the normal path: no "admin:" marker on either copy.
  for(const img of fake.images.values())assert.ok(!img.source_url.startsWith("admin:"),img.source_url);
  const callsAfterFirst=fetchCalls.n;
  assert.equal(callsAfterFirst,2);
  const second=await backfillEventPhotos(SITE);
  assert.deepEqual(second,{fixed:0,skipped:2,failed:0});
  assert.equal(fetchCalls.n,callsAfterFirst,"a fixed event is never fetched again");
 }finally{restore()}
});

test("backfillEventPhotos leaves an event that already has a real photo alone",async()=>{
 const {fake,fetchCalls,restore}=fakeDb();
 const key=imageKey(DOTD_FLYER_URL);
 fake.events.set(2937838,{image_url:`/img/${key}`});
 fake.images.set(key,{source_url:DOTD_FLYER_URL});
 try{
  const out=await backfillEventPhotos(SITE);
  assert.equal(out.fixed,1,"only the Dog Fest event is fixed");
  assert.equal(out.skipped,1,"the Day of the Dead event is recorded as done, not re-stored");
  assert.equal(fake.events.get(2937838)?.image_url,`/img/${key}`);
  assert.equal(fetchCalls.n,1,"the already-fixed photo is never fetched");
 }finally{restore()}
});

test("backfillEventPhotos retries a photo whose fetch fails instead of recording it",async()=>{
 const {fake,fetchCalls,restore}=fakeDb();
 const origFetch=globalThis.fetch;
 (globalThis as any).fetch=async(url:string)=>{
  fetchCalls.n++;
  if(String(url).includes("goriverwalk.com"))return new Response("gone",{status:404});
  return origFetch(url);
 };
 try{
  const out=await backfillEventPhotos(SITE);
  assert.deepEqual(out,{fixed:1,skipped:0,failed:1});
  assert.equal(fake.events.get(2937838)?.image_url,null);
  assert.equal(fake.backfills.has(2937838),false,"a failed fix is not recorded, so the next run retries it");
  assert.equal(fake.backfills.has(350077),true);
 }finally{restore()}
});

// --- self-heal at ingest -----------------------------------------------------

const ext=(over:any={})=>({id:"x-1",title:"Day of the Dead",date:"2026-11-07",venue:"Esplanade Park",image:"https://www.goriverwalk.com/wp-content/uploads/2026/10/DOTD26-Flyer-R2-663x1024.jpg",...over} as any);
function healDb(fetchImpl:any){
 const origQuery=(db as any).query,origFetch=globalThis.fetch;
 (db as any).query=async(sql:string,params?:any[])=>{
  if(typeof sql==="string"&&sql.includes("insert into images"))return{rowCount:1};
  if(typeof sql==="string"&&sql.includes("select 1 from images where key=$1"))return{rowCount:0,rows:[]};
  return{rows:[],rowCount:0};
 };
 if(fetchImpl)(globalThis as any).fetch=fetchImpl;
 return()=>{(db as any).query=origQuery;(globalThis as any).fetch=origFetch};
}
const okFetch=async()=>new Response(await portrait(),{status:200,headers:{"content-type":"image/jpeg"}});
const badFetch=async()=>new Response("gone",{status:404});

test("healRecordPhoto leaves records with no image, a stored copy, or an Instagram link alone",async()=>{
 const restore=healDb(okFetch);
 try{
  const noPic=ext({image:undefined});
  assert.equal(await healRecordPhoto(noPic,async()=>null),false);
  assert.equal(noPic.image,undefined);
  const stored=ext({image:"/img/aaaaaaaaaaaaaaaaaaaaaaaa"});
  assert.equal(await healRecordPhoto(stored,async()=>null),false);
  assert.equal(stored.image,"/img/aaaaaaaaaaaaaaaaaaaaaaaa");
  const ig=ext({image:"https://scontent.cdninstagram.com/v/abc.jpg?oe=1234ABCD"});
  assert.equal(await healRecordPhoto(ig,async()=>null),false,"Instagram links were already attempted upstream");
  assert.ok(String(ig.image).includes("cdninstagram"));
 }finally{restore()}
});

test("healRecordPhoto stores a website photo when the event has none yet",async()=>{
 const restore=healDb(okFetch);
 try{
  const e=ext();
  assert.equal(await healRecordPhoto(e,async()=>null),true);
  assert.equal(e.image,`/img/${imageKey(DOTD_FLYER_URL)}`);
 }finally{restore()}
});

test("healRecordPhoto keeps the stored copy when it is the same photo, and replaces it when the source has a new one",async()=>{
 const restore=healDb(okFetch);
 try{
  const same=ext();
  assert.equal(await healRecordPhoto(same,async()=>({image_url:`/img/${imageKey(DOTD_FLYER_URL)}`})),false);
  assert.equal(same.image,`/img/${imageKey(DOTD_FLYER_URL)}`);
  const newer=ext();
  assert.equal(await healRecordPhoto(newer,async()=>({image_url:"/img/cccccccccccccccccccccccc"})),true);
  assert.equal(newer.image,`/img/${imageKey(DOTD_FLYER_URL)}`);
 }finally{restore()}
});

test("healRecordPhoto preserves the stored copy when the new photo cannot be fetched",async()=>{
 const restore=healDb(badFetch);
 try{
  const e=ext();
  assert.equal(await healRecordPhoto(e,async()=>({image_url:"/img/cccccccccccccccccccccccc"})),false);
  assert.equal(e.image,"/img/cccccccccccccccccccccccc","the old stored photo survives a failed fetch");
 }finally{restore()}
});

test("the heal cap is 10 copy attempts per source per run",()=>{
 assert.equal(MAX_PHOTO_HEALS_PER_SOURCE,10);
});

// --- the upsert rule ---------------------------------------------------------

test("IMAGE_UPSERT never lets a re-read wipe or downgrade a stored photo",()=>{
 assert.ok(IMAGE_UPSERT.includes("excluded.image_url like '/img/%'"),"a new stored copy wins");
 assert.ok(IMAGE_UPSERT.includes("events.image_url like '/img/%'"),"an existing stored copy beats an external link");
 assert.ok(IMAGE_UPSERT.includes("coalesce(excluded.image_url,events.image_url)"),"a read with no picture keeps what is there");
 assert.ok(!IMAGE_UPSERT.includes("$34"),"the old Instagram branch that overwrote with null is gone");
});

// --- purge treatment ---------------------------------------------------------

test("purgeImages treats an auto-fixed photo like any other photo (no exemption)",async()=>{
 const orig=(db as any).query;
 let deleteSql="";
 (db as any).query=async(sql:string)=>{
  if(typeof sql==="string"&&sql.includes("delete from images")){deleteSql=sql;return{rowCount:0}}
  return{rows:[]};
 };
 try{
  await purgeImages();
  assert.ok(deleteSql.includes("current_date-90"),"the 90-day protection stays");
  assert.ok(deleteSql.includes("not like 'admin:%'"),"only admin-set photos are exempt");
  assert.ok(!/auto|backfill|photo_backfills/i.test(deleteSql),"nothing exempts auto-fixed photos");
 }finally{(db as any).query=orig}
});

// --- the caption -------------------------------------------------------------

test("fillFromCopies shows a normal stored photo with no Illustrative caption",async()=>{
 const orig=(db as any).query;
 const KEY="dddddddddddddddddddddddd";
 (db as any).query=async(sql:string,params?:any[])=>{
  if(typeof sql==="string"&&sql.includes("local_date=$1::date"))return{rows:[]};
  if(typeof sql==="string"&&sql.includes("select source_url from images where key=$1"))return{rows:[{source_url:DOTD_FLYER_URL}]};
  if(typeof sql==="string"&&sql.includes("select 1 from images where key=$1"))return{rows:[{1:1}],rowCount:1};
  return{rows:[]};
 };
 try{
  const out=await fillFromCopies({id:2937838,source:"Riverwalk Fort Lauderdale",title:"Day of the Dead",description:"A long real description with plenty of detail.",image:`/img/${KEY}`,city:"Fort Lauderdale, FL",lat:null,lng:null,ageMin:null,ageMax:null,start:new Date("2026-11-07T15:00:00-05:00"),tz:"America/New_York"} as any);
  assert.equal(out.image,`/img/${KEY}`);
  assert.equal(out.stockImage,undefined);
 }finally{(db as any).query=orig}
});
