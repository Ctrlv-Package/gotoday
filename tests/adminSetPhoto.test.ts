import {test} from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {NextRequest} from "next/server";
import {db} from "../lib/db";
import {purgeImages} from "../lib/images";
import {fillFromCopies} from "../lib/copies";
import {POST} from "../app/api/admin/images/route";

// Admin-set photo: the Day of the Dead 2026 flyer (portrait 663x1024) and the Weston
// Dog Fest flyer (square 1248x1248) are real photos the listings never stored, so the
// admin step has to store them whole and point only the named event at them.
const SECRET="test-secret";
const DOTD_URL="https://www.goriverwalk.com/wp-content/uploads/2026/10/DOTD26-Flyer-R2-663x1024.jpg";

const portrait=()=>sharp({create:{width:663,height:1024,channels:3,background:{r:220,g:110,b:30}}}).jpeg().toBuffer();
const square=()=>sharp({create:{width:1248,height:1248,channels:3,background:{r:90,g:40,b:140}}}).jpeg().toBuffer();
const big=()=>sharp({create:{width:2000,height:3000,channels:3,background:{r:30,g:120,b:60}}}).jpeg().toBuffer();
const tiny=async()=>{const noise=Buffer.alloc(100*100*3);for(let i=0;i<noise.length;i++)noise[i]=Math.floor(Math.random()*256);return sharp(noise,{raw:{width:100,height:100,channels:3}}).jpeg({quality:100}).toBuffer()};

type Captured={inserts:{sql:string;params:any[]}[];updates:{sql:string;params:any[]}[]};
async function callSet(body:any,opts:{fetchImpl?:any;event?:any;multipart?:{fileName:string;buf:Buffer}}={}){
 const origQuery=(db as any).query,origFetch=globalThis.fetch,origSecret=process.env.INGESTION_SECRET;
 process.env.INGESTION_SECRET=SECRET;
 const captured:Captured={inserts:[],updates:[]};
 let lookedUp=opts.event===undefined?{id:2937838,title:"Day of the Dead"}:opts.event;
 (db as any).query=async(sql:string,params?:any[])=>{
  if(typeof sql==="string"&&sql.includes("insert into images")){captured.inserts.push({sql,params:params||[]});return{rowCount:1}}
  if(typeof sql==="string"&&sql.includes("select id,title from events where id=$1"))return{rows:lookedUp?[lookedUp]:[]};
  if(typeof sql==="string"&&sql.startsWith("update events set image_url=")){captured.updates.push({sql,params:params||[]});return{rows:[{id:params?.[1]??lookedUp?.id,title:lookedUp?.title}]}}
  return{rows:[]};
 };
 if(opts.fetchImpl)(globalThis as any).fetch=opts.fetchImpl;
 try{
  let req:NextRequest;
  if(opts.multipart){
   const fd=new FormData();
   fd.append("id",String(body.id??""));
   const b=opts.multipart.buf;
   fd.append("file",new File([b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength) as ArrayBuffer],opts.multipart.fileName,{type:"image/jpeg"}));
   req=new NextRequest("http://localhost/api/admin/images",{method:"POST",headers:{authorization:`Bearer ${SECRET}`},body:fd});
  }else{
   req=new NextRequest("http://localhost/api/admin/images",{method:"POST",
    headers:{authorization:`Bearer ${SECRET}`,"content-type":"application/json"},body:JSON.stringify(body)});
  }
  const res=await POST(req);
  return{status:res.status,body:await res.json(),captured};
 }finally{(db as any).query=origQuery;(globalThis as any).fetch=origFetch;process.env.INGESTION_SECRET=origSecret}
}

test("set by URL stores the portrait flyer whole and points only that event at it",async()=>{
 const img=await portrait();
 const {status,body,captured}=await callSet({id:"db-2937838",imageUrl:DOTD_URL},
  {fetchImpl:async()=>new Response(img,{status:200,headers:{"content-type":"image/jpeg"}})});
 assert.equal(status,200);
 assert.equal(body.ok,true);
 assert.equal(body.id,2937838);
 assert.equal(body.title,"Day of the Dead");
 assert.match(body.image,/^\/img\/[0-9a-f]{24}$/);
 // Stored whole: the 663x1024 flyer keeps its portrait shape (a 900x600 cover crop would not).
 assert.equal(captured.inserts.length,1);
 const stored=captured.inserts[0].params[1] as Buffer;
 const meta=await sharp(stored).metadata();
 assert.equal(meta.width,663);
 assert.equal(meta.height,1024);
 // Marked as an admin photo, so the purge keeps it after the event passes.
 assert.ok(String(captured.inserts[0].params[3]).startsWith("admin:"),`source_url was ${captured.inserts[0].params[3]}`);
 assert.ok(String(captured.inserts[0].params[3]).includes("goriverwalk.com"));
 // Only the named row changes.
 assert.equal(captured.updates.length,1);
 assert.ok(captured.updates[0].sql.includes("where id=$2"));
 assert.equal(captured.updates[0].params[0],body.image);
 assert.equal(captured.updates[0].params[1],2937838);
});

test("set by file upload stores the square flyer whole",async()=>{
 const img=await square();
 const {status,body,captured}=await callSet({id:"db-350077"},
  {multipart:{fileName:"dogfest-flyer.jpg",buf:img},event:{id:350077,title:"Weston Dog Fest"}});
 assert.equal(status,200);
 assert.equal(body.ok,true);
 assert.equal(body.id,350077);
 assert.equal(body.title,"Weston Dog Fest");
 assert.match(body.image,/^\/img\/[0-9a-f]{24}$/);
 assert.equal(captured.updates[0].params[1],350077);
 const stored=captured.inserts[0].params[1] as Buffer;
 const meta=await sharp(stored).metadata();
 assert.equal(meta.width,1248);
 assert.equal(meta.height,1248);
 assert.ok(String(captured.inserts[0].params[3]).startsWith("admin:upload:dogfest-flyer.jpg"));
});

test("a bigger photo is fit inside 1600px with its aspect kept, never cropped",async()=>{
 const img=await big();
 const {status,body,captured}=await callSet({id:"db-2937838",imageUrl:DOTD_URL},
  {fetchImpl:async()=>new Response(img,{status:200,headers:{"content-type":"image/jpeg"}})});
 assert.equal(status,200);
 assert.equal(body.ok,true);
 const stored=captured.inserts[0].params[1] as Buffer;
 const meta=await sharp(stored).metadata();
 assert.equal(meta.width,1067);
 assert.equal(meta.height,1600);
});

test("purgeImages keeps admin-set photos even after the event passes the 90-day window",async()=>{
 const orig=(db as any).query;
 let deleteSql="";
 (db as any).query=async(sql:string)=>{
  if(typeof sql==="string"&&sql.includes("delete from images")){deleteSql=sql;return{rowCount:0}}
  return{rows:[]};
 };
 try{
  await purgeImages();
  assert.ok(deleteSql.includes("current_date-90"),"the 90-day protection stays");
  assert.ok(deleteSql.includes("not like 'admin:%'"),"admin-set photos are exempt from the purge");
 }finally{(db as any).query=orig}
});

test("set without the secret is denied",async()=>{
 const origSecret=process.env.INGESTION_SECRET;
 process.env.INGESTION_SECRET=SECRET;
 try{
  const req=new NextRequest("http://localhost/api/admin/images",{method:"POST",
   headers:{"content-type":"application/json"},body:JSON.stringify({id:"db-2937838",imageUrl:DOTD_URL})});
  const res=await POST(req);
  assert.equal(res.status,401);
  assert.deepEqual(await res.json(),{ok:false,error:"Unauthorized"});
 }finally{process.env.INGESTION_SECRET=origSecret}
});

test("set rejects a missing id",async()=>{
 const {status,body}=await callSet({imageUrl:DOTD_URL},{fetchImpl:async()=>new Response(await portrait(),{status:200})});
 assert.equal(status,400);
 assert.match(body.error,/Event id required/);
});

test("set rejects an unknown event id",async()=>{
 const {status,body}=await callSet({id:"db-999999",imageUrl:DOTD_URL},
  {fetchImpl:async()=>new Response(await portrait(),{status:200}),event:null});
 assert.equal(status,400);
 assert.match(body.error,/No event with that id/);
});

test("set rejects an unreachable image URL",async()=>{
 const {status,body}=await callSet({id:"db-2937838",imageUrl:"https://example.com/gone.jpg"},
  {fetchImpl:async()=>new Response("gone",{status:404})});
 assert.equal(status,400);
 assert.match(body.error,/HTTP 404/);
});

test("set rejects a URL that is not a photo",async()=>{
 const html=`<html><body>${"x".repeat(3000)}</body></html>`;
 const {status,body}=await callSet({id:"db-2937838",imageUrl:"https://example.com/page.html"},
  {fetchImpl:async()=>new Response(html,{status:200,headers:{"content-type":"text/html"}})});
 assert.equal(status,400);
 assert.match(body.error,/not a readable photo/);
});

test("set rejects a photo smaller than 200x150",async()=>{
 const {status,body}=await callSet({id:"db-2937838",imageUrl:DOTD_URL},
  {fetchImpl:async()=>new Response(await tiny(),{status:200,headers:{"content-type":"image/jpeg"}})});
 assert.equal(status,400);
 assert.match(body.error,/not a readable photo/);
});

test("the existing clear-by-id still works",async()=>{
 const {status,body,captured}=await callSet({id:"db-2937838"});
 assert.equal(status,200);
 assert.equal(body.ok,true);
 assert.equal(captured.updates.length,1);
 assert.ok(captured.updates[0].sql.includes("set image_url=null"));
});

// The event page fills its photo from the listing and its same-day copies, preferring
// the organizer's calendar over an Instagram post. An admin-set photo is an explicit
// choice for the listing, so it must win over a better-ranked copy — and it is never
// an "Illustrative photo" (stockImage stays unset).
const TZ="America/New_York";
const ADMIN_KEY="aaaaaaaaaaaaaaaaaaaaaaaa";
const COPY_KEY="bbbbbbbbbbbbbbbbbbbbbbbb";
function fillStub(admin:boolean){
 const orig=(db as any).query;
 (db as any).query=async(sql:string,params?:any[])=>{
  if(typeof sql==="string"&&sql.includes("local_date=$1::date"))return{rows:[{id:2937840,title:"Day of the Dead",description:"A long real description with plenty of detail.",image_url:`/img/${COPY_KEY}`,city:"Fort Lauderdale",age_min:null,age_max:null,start_at:"2026-11-07T20:00:00.000Z",end_at:null,source:"City of Fort Lauderdale",venue:"Esplanade Park",address:null,lat:null,lng:null}]};
  if(typeof sql==="string"&&sql.includes("select source_url from images where key=$1"))return{rows:admin?[{source_url:`admin:${DOTD_URL}`.slice(0,500)}]:[{source_url:"https://cdninstagram.com/p/abc.jpg"}]};
  if(typeof sql==="string"&&sql.includes("select 1 from images where key=$1"))return{rows:[{1:1}],rowCount:1};
  return{rows:[]};
 };
 return()=>{(db as any).query=orig};
}
const fillEv=(image:string)=>({id:2937838,source:"Downtown Fort Lauderdale · Instagram",title:"Day of the Dead",description:"",image,city:"Fort Lauderdale, FL",lat:null,lng:null,ageMin:null,ageMax:null,start:new Date("2026-11-07T15:00:00-05:00"),tz:TZ} as any);

test("fillFromCopies lets an admin-set photo win over a better-ranked copy, with no Illustrative caption",async()=>{
 const restore=fillStub(true);
 try{
  const out=await fillFromCopies(fillEv(`/img/${ADMIN_KEY}`));
  assert.equal(out.image,`/img/${ADMIN_KEY}`);
  assert.equal(out.stockImage,undefined);
 }finally{restore()}
});

test("fillFromCopies still prefers the organizer's calendar copy for a non-admin photo",async()=>{
 const restore=fillStub(false);
 try{
  const out=await fillFromCopies(fillEv(`/img/${ADMIN_KEY}`));
  assert.equal(out.image,`/img/${COPY_KEY}`);
  assert.equal(out.stockImage,undefined);
 }finally{restore()}
});
