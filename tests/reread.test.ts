import {test} from "node:test";
import assert from "node:assert/strict";
import {NextRequest} from "next/server";
import {db} from "../lib/db";
import {POST} from "../app/api/admin/reread/route";

// The re-read fills a missing end time from the official page's stated range
// (Symphony in the Park, Dec 2026: the page says "Date: 12/12/2026 5:00 PM -
// 6:15 PM" and the row has no end_at, so the page shows only "5:00 PM").
// The CURRENT re-read (before this fix) never touched end_at at all.
const PAGE=`<html><body><div>Date: 12/12/2026 5:00 PM - 6:15 PM</div><p>Enjoy a holiday concert al fresco.</p></body></html>`;
const row=(o:any={})=>({id:3981018,title:"Symphony in the Park: Holiday Favorites",description:"Enjoy a holiday concert al fresco. NEW LOCATION",
 price_text:null,is_free:false,tags:[],official_url:"https://www.westonfl.org/Home/Components/Calendar/Event/3764/20?curm=12&cury=2026",
 good_to_know:null,start_at:"2026-12-12T22:00:00.000Z",end_at:null,timezone:"America/New_York",
 source:"City of Weston",venue:"Weston Regional Park",...o});

async function callReread(rowData:any,html:string){
 const origQuery=(db as any).query,origFetch=globalThis.fetch,origSecret=process.env.INGESTION_SECRET;
 process.env.INGESTION_SECRET="test-secret";
 const updates:{sql:string;params:any[]}[]=[];
 (db as any).query=async(sql:string,params?:any[])=>{
  if(typeof sql==="string"&&sql.includes("where e.id=$1"))return{rows:[rowData]};
  if(typeof sql==="string"&&sql.startsWith("update events set")){updates.push({sql,params:params||[]});return{rowCount:1}}
  return{rows:[]};
 };
 (globalThis as any).fetch=async()=>new Response(html,{status:200,headers:{"content-type":"text/html"}});
 try{
  const req=new NextRequest("http://localhost/api/admin/reread",{method:"POST",
   headers:{authorization:"Bearer test-secret","content-type":"application/json"},body:JSON.stringify({id:"db-3981018"})});
  const res=await POST(req);
  return{body:await res.json(),updates};
 }finally{(db as any).query=origQuery;(globalThis as any).fetch=origFetch;process.env.INGESTION_SECRET=origSecret}
}

test("reread fills a missing end_at from the official page's range",async()=>{
 const {body,updates}=await callReread(row(),PAGE);
 assert.equal(body.ok,true);
 assert.equal(body.endFilled,true);
 const end=updates.find(u=>u.sql.includes("set end_at"));
 assert.ok(end,"expected an end_at update");
 assert.ok(end!.params[0] instanceof Date);
 assert.equal((end!.params[0] as Date).toISOString(),"2026-12-12T23:15:00.000Z");
 assert.equal(end!.params[1],3981018);
});

test("reread does not fill an end when the page's range starts at another time",async()=>{
 const other=`<html><body><div>Date: 12/12/2026 6:00 PM - 7:00 PM</div><p>Something else.</p></body></html>`;
 const {body,updates}=await callReread(row(),other);
 assert.equal(body.ok,true);
 assert.equal(body.endFilled,false);
 assert.equal(updates.filter(u=>u.sql.includes("set end_at")).length,0);
});

test("reread leaves an existing end_at alone",async()=>{
 const {body,updates}=await callReread(row({end_at:"2026-12-12T23:15:00.000Z"}),PAGE);
 assert.equal(body.ok,true);
 assert.equal(body.endFilled,false);
 assert.equal(updates.filter(u=>u.sql.includes("set end_at")).length,0);
});
