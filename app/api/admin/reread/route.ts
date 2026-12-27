// POST /api/admin/reread {id:"db-123"} (Bearer INGESTION_SECRET): self-heal for an
// already-ingested row, in order:
// 1. Delete it when the discovery rule rejects it — a permanent-attraction listing (Flamingo
//    Pond viewing, Dec 2026) that serve time already hides from lists and detail pages.
// 2. Fill the admission price when the row has none and the venue is known to charge — a
//    listing ingested before the venue-admission rule existed. The price is written to
//    price_text and the row is marked paid, so the Cost line and the Paid chip show the amount.
// 3. Re-read the official page and fill its "Good to know" note (existing behavior: proof of
//    residency, an ID, an age limit, tickets/registration required). Nothing is written when the
//    page states no requirement, and an existing note is left alone.
// 4. Fill a missing end time from the same page re-read: the official page states the range
//    ("Date: 12/12/2026 5:00 PM - 6:15 PM"), and a listing that arrived without one (Symphony
//    in the Park, Dec 2026) shows only its start time. Trusted only when the range's start
//    is the row's own start, so a "9 AM - 5 PM" in the write-up (opening hours) can't land.
// A row handled by (1) or (2) returns deleted:true / fixed:true and skips the page re-read.
// One row only — other dates of the same event re-read on their own runs. The next ingest run
// re-reads the source with the fixed reader (cache v6) and persists the same fixes.
import {NextRequest,NextResponse} from "next/server";
import {requireAdmin} from "../../../../lib/adminAuth";
import {db} from "../../../../lib/db";
import {ensureSchema} from "../../../../lib/schema";
import {fetchRetry} from "../../../../lib/http";
import {extractGoodToKnow} from "../../../../lib/goodToKnow";
import {decodeEntities} from "../../../../lib/html";
import {discoveryRejection} from "../../../../lib/ingestion/utils";
import {venueAdmissionPrice,venueIsPaid} from "../../../../lib/venueAdmission";
import {localParts,zonedToUtc} from "../../../../lib/time";
import {parseTimeRange} from "../../../../lib/sources/opencities";
import type {EventRecord} from "../../../../lib/ingestion/types";
export const dynamic="force-dynamic";
const HEADERS={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
 "Accept":"text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8","Accept-Language":"en-US,en;q=0.9"};
export async function POST(req:NextRequest){
 const denied=requireAdmin(req);if(denied)return denied;
 const b:any=await req.json().catch(()=>({}));const id=Number(String(b?.id||"").replace(/^db-/,""));
 if(!id)return NextResponse.json({ok:false,error:"id required"},{status:400});
 await ensureSchema();
 const ev=(await db.query(`select e.id,e.title,e.description,e.price_text,e.is_free,e.tags,e.official_url,e.good_to_know,e.start_at,e.end_at,e.timezone,
  s.name as source,v.name as venue from events e join sources s on s.id=e.source_id left join venues v on v.id=e.venue_id where e.id=$1`,[id])).rows[0];
 if(!ev)return NextResponse.json({ok:false,error:"no such event"},{status:404});
 const title=decodeEntities(ev.title||""),desc=decodeEntities(ev.description||"");
 // (1) Same discovery rule as the list route and the detail page: a listing the filter rejects
 // has no public page, even by direct link — deleting it just makes permanent what serve time
 // already hides. Same record shape as lib/event-detail.ts loadEvent (no stored time).
 const asRecord:EventRecord={id:`db-${id}`,title,city:"",venue:ev.venue||"",date:"",time:"",url:ev.official_url||"",category:"",genre:"",desc,tags:Array.isArray(ev.tags)?ev.tags:[],emoji:"",source:ev.source,isDiscoveryEligible:/^Ticketmaster/.test(ev.source||"")?true:undefined};
 const why=discoveryRejection(asRecord);
 if(why){await db.query("delete from events where id=$1",[id]);return NextResponse.json({ok:true,event:title,deleted:true,reason:why});}
 // (2) A venue that charges admission: fill the price the source never stated. Same fallback as
 // serve time, but written to the row so the Cost line and the Paid chip show the amount.
 // A ticketed venue with no verified amount (Broward Center) writes the Paid mark with no
 // amount — and keeps going to the re-read below instead of returning early.
 if(!ev.price_text){const ap=venueAdmissionPrice({venue:ev.venue,title,desc,priceText:ev.price_text});
  if(ap){const tags=[...new Set([...(Array.isArray(ev.tags)?ev.tags.filter((t:string)=>t!=="Free"):[]),"Paid"])];
   await db.query("update events set price_text=$1,is_free=false,tags=$2,updated_at=now() where id=$3",[ap,tags,id]);
   return NextResponse.json({ok:true,event:title,fixed:true,priceText:ap});}
  else if(venueIsPaid({venue:ev.venue,title,desc,priceText:ev.price_text})){const tags=[...new Set([...(Array.isArray(ev.tags)?ev.tags.filter((t:string)=>t!=="Free"):[]),"Paid"])];
   await db.query("update events set is_free=false,free_assumed=false,tags=$1,updated_at=now() where id=$2",[tags,id]);}}
 // (3) Existing behavior: re-read the official page for the "Good to know" note.
 if(!/^https?:\/\//.test(ev.official_url||""))return NextResponse.json({ok:false,error:"event has no official page"},{status:400});
 const r=await fetchRetry(ev.official_url,{headers:HEADERS,cache:"no-store"},1).catch(()=>null);
 if(!r||!r.ok)return NextResponse.json({ok:false,error:`couldn't open the official page (HTTP ${r?.status||"?"})`},{status:502});
 const html=await r.text();
 const note=extractGoodToKnow(html);
 // (4) A missing end time, from the same page: the official page states the range
 // ("Date: 12/12/2026 5:00 PM - 6:15 PM"). Only when the range's start is the row's
 // own start — a "9 AM - 5 PM" in the write-up is opening hours, not the event —
 // and the end is after the start and within the same day's sanity bound.
 let endFilled=false;
 if(!ev.end_at&&ev.start_at){
  const tz=ev.timezone||"America/New_York",lp=localParts(new Date(ev.start_at),tz),range=parseTimeRange(html);
  if(range&&range.start===lp.time){
   const start=new Date(ev.start_at),end=zonedToUtc(lp.date,range.end,tz);
   if(end>start&&end.getTime()-start.getTime()<16*3600e3){
    await db.query("update events set end_at=$1,updated_at=now() where id=$2",[end,id]);
    endFilled=true;
   }
  }
 }
 if(note)await db.query("update events set good_to_know=$1,updated_at=now() where id=$2",[note,id]);
 return NextResponse.json({ok:true,event:title,found:!!note,goodToKnow:note||ev.good_to_know||null,endFilled});
}
