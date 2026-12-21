import {test} from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {db} from "../lib/db";
import {imageKey,storePhotoFromUrl,lastPhotoStoreError} from "../lib/images";
import {backfillMissingPhotos,MAX_GENERAL_PHOTO_BACKFILLS_PER_RUN} from "../lib/photoBackfill";
import {pageFacts} from "../lib/sources/freeDetails";
import {applyDetailsToRecord} from "../lib/sources/instagram";
import {followedPlaceholder} from "../lib/me";
import EventCard from "../app/components/EventCard";
import {ES,RU} from "../lib/i18n-dict";
import type {EventRecord} from "../lib/ingestion/types";

// Fetch the original photo at ingest + label the substitutes on the cards
// (Pedro, Dec 21, 2026): the venue-page enrichment now brings the organizer's own
// og:image home, a general backfill copies real photos for photo-less events, and
// a card whose photo is a library substitute says so — the same "Illustrative
// photo" the detail page already shows. Every rule here is general: no fixture
// names a fix for one event.

const photo=()=>sharp({create:{width:800,height:600,channels:3,background:{r:40,g:120,b:200}}}).jpeg().toBuffer();
const page=(head:string)=>`<html><head><title>Test Event</title><meta property="og:title" content="Test Event">${head}</head><body>${"x".repeat(200)}</body></html>`;

// ---- Part 1: pageFacts — the venue page's own share image ----

test("pageFacts: a good og:image is the event's photo",()=>{
 const f=pageFacts(page(`<meta property="og:image" content="https://example.com/photos/flyer.jpg">`));
 assert.equal(f.image,"https://example.com/photos/flyer.jpg");
});

test("pageFacts: twitter:image is the fallback when there is no og:image",()=>{
 const f=pageFacts(page(`<meta name="twitter:image" content="https://example.com/photos/tw.jpg">`));
 assert.equal(f.image,"https://example.com/photos/tw.jpg");
});

test("pageFacts: a logo or banner og:image is rejected, not stored",()=>{
 for(const u of ["https://example.com/assets/logo.png","https://example.com/images/share-image.jpg","https://example.com/og-image.jpg"]){
  assert.equal(pageFacts(page(`<meta property="og:image" content="${u}">`)).image,undefined,u);
 }
});

test("pageFacts: a relative og:image is not the event's photo",()=>{
 assert.equal(pageFacts(page(`<meta property="og:image" content="/photos/flyer.jpg">`)).image,undefined);
});

test("pageFacts: an og:image URL with &amp; is decoded",()=>{
 const f=pageFacts(page(`<meta property="og:image" content="https://example.com/photos/flyer.jpg?x=1&amp;y=2">`));
 assert.equal(f.image,"https://example.com/photos/flyer.jpg?x=1&y=2");
});

// ---- Part 1: applyDetailsToRecord — the enrichment's photo ----

const rec=(over:Partial<EventRecord>={}):EventRecord=>({id:"x",title:"Test Event",city:"Weston",venue:"",date:"2026-12-20",time:"18:00",url:"https://www.instagram.com/p/x/",category:"Family",genre:"Venue Event",desc:"Posted by @test.",tags:["Family"],emoji:"🎉",source:"Test · Instagram",...over});
const GOOD="https://example.com/photos/flyer.jpg",PAGE="https://example.com/events/test";

test("applyDetailsToRecord: an event with no photo takes the official page's og:image",()=>{
 const e=applyDetailsToRecord(rec(),{image:GOOD,url:PAGE});
 assert.equal(e.image,GOOD);
 assert.equal(e.imageBorrowed,undefined);
});

test("applyDetailsToRecord: a real own-slide photo is never replaced by the og:image",()=>{
 const e=applyDetailsToRecord(rec({image:"/img/75873142fcfc218efcc812d4"}),{image:GOOD,url:PAGE});
 assert.equal(e.image,"/img/75873142fcfc218efcc812d4");
});

test("applyDetailsToRecord: a borrowed photo is replaced by the og:image, and the borrow flag clears",()=>{
 const e=applyDetailsToRecord(rec({image:"https://cdn.example.com/other.jpg",imageBorrowed:true}),{image:GOOD,url:PAGE});
 assert.equal(e.image,GOOD);
 assert.equal(e.imageBorrowed,undefined);
});

test("applyDetailsToRecord: a logo/banner og:image stores nothing",()=>{
 const e=applyDetailsToRecord(rec(),{image:"https://example.com/assets/logo.png",url:PAGE});
 assert.equal(e.image,undefined);
});

test("applyDetailsToRecord: a relative og:image resolves against the official page",()=>{
 const e=applyDetailsToRecord(rec(),{image:"/photos/flyer.jpg",url:PAGE});
 assert.equal(e.image,"https://example.com/photos/flyer.jpg");
});

// ---- Part 1: storePhotoFromUrl — the generic/shared rejection at the choke point ----

test("storePhotoFromUrl: a logo URL stores nothing and never fetches",async()=>{
 const origQuery=(db as any).query,origFetch=globalThis.fetch;
 let fetches=0;
 (db as any).query=async()=>({rows:[],rowCount:0});
 (globalThis as any).fetch=async()=>{fetches++;return new Response(await photo(),{status:200,headers:{"content-type":"image/jpeg"}})};
 try{
  assert.equal(await storePhotoFromUrl("https://example.com/assets/logo.png"),undefined);
  assert.match(lastPhotoStoreError,/logo or banner/);
  assert.equal(fetches,0);
 }finally{(db as any).query=origQuery;(globalThis as any).fetch=origFetch}
});

test("storePhotoFromUrl: a URL on 3+ differently-titled events stores nothing",async()=>{
 const origQuery=(db as any).query,origFetch=globalThis.fetch;
 const url="https://example.com/photos/city-festival.jpg";
 let fetches=0;
 (db as any).query=async(sql:string)=>{
  if(typeof sql==="string"&&sql.includes("group by image_url having count(distinct lower(title))>=3"))return{rows:[{image_url:url}]};
  return{rows:[],rowCount:0};
 };
 (globalThis as any).fetch=async()=>{fetches++;return new Response(await photo(),{status:200,headers:{"content-type":"image/jpeg"}})};
 try{
  assert.equal(await storePhotoFromUrl(url),undefined);
  assert.match(lastPhotoStoreError,/shared by several different events/);
  assert.equal(fetches,0);
 }finally{(db as any).query=origQuery;(globalThis as any).fetch=origFetch}
});

test("storePhotoFromUrl: a good og:image URL stores a small copy",async()=>{
 const origQuery=(db as any).query,origFetch=globalThis.fetch;
 const url="https://example.com/photos/flyer.jpg";
 const inserts:any[]=[];
 (db as any).query=async(sql:string,params?:any[])=>{
  if(typeof sql==="string"&&sql.includes("insert into images")){inserts.push(params||[]);return{rowCount:1}}
  return{rows:[],rowCount:0};
 };
 (globalThis as any).fetch=async()=>new Response(await photo(),{status:200,headers:{"content-type":"image/jpeg"}});
 try{
  assert.equal(await storePhotoFromUrl(url),`/img/${imageKey(url)}`);
  assert.equal(inserts.length,1);
  const meta=await sharp(inserts[0][1] as Buffer).metadata();
  assert.equal(meta.format,"webp");
  assert.ok(meta.width!<=800);
 }finally{(db as any).query=origQuery;(globalThis as any).fetch=origFetch}
});

// ---- Part 1b: backfillMissingPhotos — the general photo-less backlog ----

type Cand={id:number;title:string;image_url:string|null;official_url:string|null};
async function runBackfill(candidates:Cand[],opts:{existingKeys?:string[];attempted?:Map<number,string>;fetchImpl?:(url:string)=>Promise<Response>}={}){
 const origQuery=(db as any).query,origFetch=globalThis.fetch;
 const updates:any[]=[],recorded:any[]=[],inserts:any[]=[],fetchCalls:string[]=[];
 const attempted=opts.attempted??new Map<number,string>();
 (db as any).query=async(sql:string,params?:any[])=>{
  if(typeof sql!=="string")return{rows:[],rowCount:0};
  if(sql.includes("from events where status='active'"))return{rows:candidates};
  if(sql.includes("select key from images where key=any"))return{rows:(opts.existingKeys||[]).map(k=>({key:k}))};
  if(sql.includes("select image_url from photo_backfills where event_id"))return{rows:attempted.has(params![0])?[{image_url:attempted.get(params![0])}]:[]};
  if(sql.includes("insert into images")){inserts.push(params||[]);return{rowCount:1}}
  if(sql.includes("update events set image_url")){updates.push(params||[]);return{rowCount:1}}
  if(sql.includes("insert into photo_backfills")){recorded.push(params||[]);attempted.set(params![0],params![1]);return{rowCount:1}}
  return{rows:[],rowCount:0};
 };
 (globalThis as any).fetch=async(url:string)=>{
  fetchCalls.push(url);
  if(opts.fetchImpl)return opts.fetchImpl(url);
  if(url.endsWith(".jpg"))return new Response(await photo(),{status:200,headers:{"content-type":"image/jpeg"}});
  return new Response("not found",{status:404});
 };
 try{
  const out=await backfillMissingPhotos();
  return{out,updates,recorded,inserts,fetchCalls};
 }finally{(db as any).query=origQuery;(globalThis as any).fetch=origFetch}
}

test("backfill: an external image_url gets a /img/ copy, the pointer and the record",async()=>{
 const url="https://example.com/photos/flyer1.jpg";
 const {out,updates,recorded}=await runBackfill([{id:1,title:"A",image_url:url,official_url:null}]);
 assert.deepEqual(out,{fixed:1,skipped:0,failed:0});
 assert.equal(updates[0][0],`/img/${imageKey(url)}`);
 assert.equal(updates[0][1],1);
 assert.deepEqual(recorded[0],[1,url]);
});

test("backfill: a photo-less event tries its official_url og:image",async()=>{
 const og="https://example.com/photos/og-flyer.jpg";
 const {out,updates,recorded,fetchCalls}=await runBackfill(
  [{id:2,title:"B",image_url:null,official_url:"https://official.example.com/event"}],
  {fetchImpl:async(url:string)=>{
   if(url.endsWith(".jpg"))return new Response(await photo(),{status:200,headers:{"content-type":"image/jpeg"}});
   return new Response(page(`<meta property="og:image" content="${og}">`),{status:200,headers:{"content-type":"text/html"}});
  }});
 assert.deepEqual(out,{fixed:1,skipped:0,failed:0});
 assert.equal(updates[0][0],`/img/${imageKey(og)}`);
 assert.deepEqual(recorded[0],[2,og]);
 assert.ok(fetchCalls.includes("https://official.example.com/event"));
});

test("backfill: a copy that already exists only fixes the pointer, with no fetch",async()=>{
 const url="https://example.com/photos/flyer1.jpg";
 const {out,updates,fetchCalls}=await runBackfill(
  [{id:1,title:"A",image_url:url,official_url:null}],
  {existingKeys:[imageKey(url)]});
 assert.deepEqual(out,{fixed:1,skipped:0,failed:0});
 assert.equal(updates[0][0],`/img/${imageKey(url)}`);
 assert.equal(fetchCalls.length,0);
});

test("backfill: an already-attempted pair is skipped, with no fetch",async()=>{
 const url="https://example.com/photos/flyer3.jpg";
 const attempted=new Map([[3,url]]);
 const {out,fetchCalls}=await runBackfill(
  [{id:3,title:"C",image_url:url,official_url:null}],{attempted});
 assert.deepEqual(out,{fixed:0,skipped:1,failed:0});
 assert.equal(fetchCalls.length,0);
});

test("backfill: the per-run cap is respected",async()=>{
 assert.ok(MAX_GENERAL_PHOTO_BACKFILLS_PER_RUN>=10);
 const cands:Cand[]=Array.from({length:25},(_,i)=>({id:100+i,title:`E${i}`,image_url:`https://example.com/photos/flyer${i}.jpg`,official_url:null}));
 const {out,fetchCalls}=await runBackfill(cands);
 assert.equal(out.fixed,MAX_GENERAL_PHOTO_BACKFILLS_PER_RUN);
 assert.equal(fetchCalls.length,MAX_GENERAL_PHOTO_BACKFILLS_PER_RUN);
});

test("backfill: a failed fetch never fails the run, and the other events still get fixed",async()=>{
 const {out}=await runBackfill([
  {id:11,title:"NoPage",image_url:null,official_url:"https://official.example.com/gone"},
  {id:12,title:"NoImage",image_url:"https://example.com/photos/gone.jpg",official_url:null},
  {id:13,title:"Good",image_url:"https://example.com/photos/flyer13.jpg",official_url:null},
 ],{fetchImpl:async(url:string)=>{
  if(url.includes("gone"))return new Response("not found",{status:404});
  return new Response(await photo(),{status:200,headers:{"content-type":"image/jpeg"}});
 }});
 assert.deepEqual(out,{fixed:1,skipped:0,failed:2});
});

test("backfill: an official page with no og:image is a failed attempt, not a crash",async()=>{
 const {out}=await runBackfill(
  [{id:14,title:"NoOg",image_url:null,official_url:"https://official.example.com/no-photo"}],
  {fetchImpl:async(url:string)=>{
   if(url.endsWith(".jpg"))return new Response(await photo(),{status:200,headers:{"content-type":"image/jpeg"}});
   return new Response(page(""),{status:200,headers:{"content-type":"text/html"}});
  }});
 assert.deepEqual(out,{fixed:0,skipped:0,failed:1});
});

test("backfill: a social-media official_url is skipped, never fetched",async()=>{
 const {out,fetchCalls}=await runBackfill(
  [{id:15,title:"Social",image_url:null,official_url:"https://www.instagram.com/p/x/"}]);
 assert.deepEqual(out,{fixed:0,skipped:1,failed:0});
 assert.equal(fetchCalls.length,0);
});

// ---- Part 2: the card caption ----

const cardBase:any={title:"Test Event",city:"Weston, FL",venue:"Town Center",date:"2026-12-20",time:"18:30:00",image:"/img/75873142fcfc218efcc812d4",desc:"A test.",tags:["Family"],isFree:true,facets:["Family","Free"]};

test("card caption: renders 'Illustrative photo' when the photo is a library substitute",()=>{
 const html=renderToStaticMarkup(createElement(EventCard,{e:{...cardBase,stockImage:true},href:"/events/db-1"}));
 assert.ok(html.includes("Illustrative photo"));
 assert.ok(html.includes("stockNote"));
});

test("card caption: absent when the photo is a real stored copy",()=>{
 const html=renderToStaticMarkup(createElement(EventCard,{e:{...cardBase},href:"/events/db-1"}));
 assert.ok(!html.includes("Illustrative photo"));
 assert.ok(!html.includes("stockNote"));
});

test("card caption: absent when there is no photo at all",()=>{
 const html=renderToStaticMarkup(createElement(EventCard,{e:{...cardBase,image:"",stockImage:true},href:"/events/db-1"}));
 assert.ok(!html.includes("Illustrative photo"));
});

test("card caption: the key is translated to Spanish and Russian",()=>{
 assert.equal(ES["Illustrative photo"],"Foto ilustrativa");
 assert.equal(RU["Illustrative photo"],"Иллюстративное фото");
});

test("followedPlaceholder: a library substitute on the last occurrence carries the stock flag",()=>{
 const f={seriesId:7,title:"Weston Dog Fest",town:"Weston, FL",next:null,
  last:{id:55,title:"Weston Dog Fest",city:"Weston, FL",venue:"Weston Regional Park",image:"/img/abcdef0123456789abcdef01",description:"Dogs!",cancelled:false,source:"City of Weston",date:"2026-03-15",time:"10:00:00",isFree:true,category:"Local",genre:"",tags:[],facets:["Free"]}};
 const withStock=followedPlaceholder(f as any,"Last time March 15, 2026.","Photo coming once the next date is announced","/img/abcdef0123456789abcdef01","/img/0123456789abcdef01234567",true);
 assert.equal(withStock.card.stockImage,true);
 const own=followedPlaceholder(f as any,"Last time March 15, 2026.","Photo coming once the next date is announced","/img/abcdef0123456789abcdef01","/img/0123456789abcdef01234567");
 assert.equal(own.card.stockImage,undefined);
});
