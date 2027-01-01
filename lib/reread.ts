// Self-heal for an already-ingested row — the logic behind POST /api/admin/reread, shared
// with the automatic sweep at the bottom of this file. In order:
// 1. Delete it when the discovery rule rejects it — a permanent-attraction listing (Flamingo
//    Pond viewing, Dec 2026) that serve time already hides from lists and detail pages.
// 2. Fill the admission price when the row has none and the venue is known to charge — a
//    listing ingested before the venue-admission rule existed. The price is written to
//    price_text and the row is marked paid, so the Cost line and the Paid chip show the amount.
// 3. Re-read the official page and fill its "Good to know" note (proof of residency, an ID,
//    an age limit, tickets/registration required). Nothing is written when the page states
//    no requirement, and an existing note is left alone.
// 4. Fill a missing end time from the same page re-read: the official page states the range
//    ("Date: 12/12/2026 5:00 PM - 6:15 PM"), and a listing that arrived without one (Symphony
//    in the Park, Dec 2026) shows only its start time. Trusted only when the range's start
//    is the row's own start, so a "9 AM - 5 PM" in the write-up (opening hours) can't land.
// A row handled by (1) or (2) returns deleted:true / fixed:true and skips the page re-read.
// One row only — other dates of the same event re-read on their own runs. The next ingest run
// re-reads the source with the fixed reader (cache v6) and persists the same fixes.
import {db} from "./db";
import {ensureSchema} from "./schema";
import {fetchRetry} from "./http";
import {extractGoodToKnow} from "./goodToKnow";
import {decodeEntities} from "./html";
import {discoveryRejection} from "./ingestion/utils";
import {venueAdmissionPrice,venueIsPaid} from "./venueAdmission";
import {localParts,zonedToUtc} from "./time";
import {parseTimeRange} from "./sources/opencities";
import type {EventRecord} from "./ingestion/types";
const HEADERS={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
 "Accept":"text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8","Accept-Language":"en-US,en;q=0.9"};

export type RereadResult=
 |{ok:true,event:string,deleted:true,reason:string}
 |{ok:true,event:string,fixed:true,priceText:string}
 |{ok:true,event:string,found:boolean,goodToKnow:string|null,endFilled:boolean}
 |{ok:false,status:number,error:string};

/** Re-read one stored row (by numeric id) and fill what it is missing. The admin route
 *  returns this result as its JSON body; the sweep below counts on the same outcomes. */
export async function rereadEvent(id:number):Promise<RereadResult>{
 await ensureSchema();
 const ev=(await db.query(`select e.id,e.title,e.description,e.price_text,e.is_free,e.tags,e.official_url,e.good_to_know,e.start_at,e.end_at,e.timezone,
  s.name as source,v.name as venue from events e join sources s on s.id=e.source_id left join venues v on v.id=e.venue_id where e.id=$1`,[id])).rows[0];
 if(!ev)return{ok:false,status:404,error:"no such event"};
 const title=decodeEntities(ev.title||""),desc=decodeEntities(ev.description||"");
 // (1) Same discovery rule as the list route and the detail page: a listing the filter rejects
 // has no public page, even by direct link — deleting it just makes permanent what serve time
 // already hides. Same record shape as lib/event-detail.ts loadEvent (no stored time).
 const asRecord:EventRecord={id:`db-${id}`,title,city:"",venue:ev.venue||"",date:"",time:"",url:ev.official_url||"",category:"",genre:"",desc,tags:Array.isArray(ev.tags)?ev.tags:[],emoji:"",source:ev.source,isDiscoveryEligible:/^Ticketmaster/.test(ev.source||"")?true:undefined};
 const why=discoveryRejection(asRecord);
 if(why){await db.query("delete from events where id=$1",[id]);return{ok:true,event:title,deleted:true,reason:why};}
 // (2) A venue that charges admission: fill the price the source never stated. Same fallback as
 // serve time, but written to the row so the Cost line and the Paid chip show the amount.
 // A ticketed venue with no verified amount (Broward Center) writes the Paid mark with no
 // amount — and keeps going to the re-read below instead of returning early.
 if(!ev.price_text){const ap=venueAdmissionPrice({venue:ev.venue,title,desc,priceText:ev.price_text});
  if(ap){const tags=[...new Set([...(Array.isArray(ev.tags)?ev.tags.filter((t:string)=>t!=="Free"):[]),"Paid"])];
   await db.query("update events set price_text=$1,is_free=false,tags=$2,updated_at=now() where id=$3",[ap,tags,id]);
   return{ok:true,event:title,fixed:true,priceText:ap};}
  else if(venueIsPaid({venue:ev.venue,title,desc,priceText:ev.price_text})){const tags=[...new Set([...(Array.isArray(ev.tags)?ev.tags.filter((t:string)=>t!=="Free"):[]),"Paid"])];
   await db.query("update events set is_free=false,free_assumed=false,tags=$1,updated_at=now() where id=$2",[tags,id]);}}
 // (3) Existing behavior: re-read the official page for the "Good to know" note.
 if(!/^https?:\/\//.test(ev.official_url||""))return{ok:false,status:400,error:"event has no official page"};
 const r=await fetchRetry(ev.official_url,{headers:HEADERS,cache:"no-store"},1).catch(()=>null);
 if(!r||!r.ok)return{ok:false,status:502,error:`couldn't open the official page (HTTP ${r?.status||"?"})`};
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
 return{ok:true,event:title,found:!!note,goodToKnow:note||ev.good_to_know||null,endFilled};
}

// ---------- The automatic sweep ----------
// The admin re-read above heals ONE row per call, so the backlog of pre-"Good to know"
// listings missing an admission price, the note, or an end time only drained when a human
// sat and clicked rows one at a time. This sweep is that loop, automated: the scheduled
// ingestion run calls it, it takes the oldest candidates first, and it re-reads them under
// two caps — at most `limit` rows per run, and at most REREAD_SWEEP_DAILY_CAP page re-reads
// in any rolling 24 hours across all runs — so the drain spreads over days instead of
// spiking page reads (and any paid-reader budget behind them) in one run. The daily cap
// counts reread_at stamps, and every re-read stamps, so the stamp count is always an
// upper bound on re-reads; rows examined and skipped without a read count against it too,
// which only makes the cap more conservative.
// Every examined row is stamped reread_at, fixed or not, and is not examined again for
// REREAD_SWEEP_RETRY_DAYS: a row whose page states no requirement would otherwise sit at
// the head of the queue forever, re-read first on every run. The one exception is a row
// whose admission-price repair returned before the page re-read while its note or end
// time is still missing: its stamp is aged to (RETRY-1) days, so the sweep comes back
// for the rest tomorrow instead of after the row's whole listing window. Only rows the site can
// actually show are queued — active, with a real official page, dated inside the same
// 30-day window ingestion lists.
export const REREAD_SWEEP_DAILY_CAP=120;
export const REREAD_SWEEP_RETRY_DAYS=30;
const SWEEP_WINDOW=200;   // candidates examined per run while looking for rows worth a page read

const SWEEP_WHERE=`e.status='active' and e.local_date>=current_date and e.local_date<=current_date+30
 and e.official_url ~ '^https?://' and (e.price_text is null or e.good_to_know is null or e.end_at is null)`;

/** Could a re-read of this row fill anything? Mirrors rereadEvent's own gates, on stored
 *  fields only (no page fetch): the note or the end time is missing, or the price is
 *  missing at a venue known to charge. Anything else is stamped and skipped unread. */
function sweepCanFix(r:any):boolean{
 if(!r.good_to_know||!r.end_at)return true;
 if(!r.price_text){const v={venue:r.venue||"",title:decodeEntities(r.title||""),desc:decodeEntities(r.description||""),priceText:r.price_text};
  return !!(venueAdmissionPrice(v)||venueIsPaid(v));}
 return false;
}

export type RereadSweepResult={checked:number,skipped:number,deleted:number,fixed:number,read:number,failed:number,left:number};

export async function rereadSweep(opts:{limit?:number,budgetMs?:number}={}):Promise<RereadSweepResult>{
 const limit=Math.max(1,Math.min(100,opts.limit??25)),deadline=Date.now()+Math.max(1e3,opts.budgetMs??240e3);
 const out:RereadSweepResult={checked:0,skipped:0,deleted:0,fixed:0,read:0,failed:0,left:0};
 await db.query("alter table events add column if not exists reread_at timestamptz").catch(()=>{});
 const used=(await db.query("select count(*)::int n from events where reread_at>now()-interval '24 hours'").catch(()=>({rows:[{n:0}]}))).rows[0].n as number;
 const take=Math.min(limit,Math.max(0,REREAD_SWEEP_DAILY_CAP-used));
 if(take>0){
  const {rows}=await db.query(`select e.id,e.title,e.description,e.price_text,e.good_to_know,e.end_at,v.name as venue
   from events e left join venues v on v.id=e.venue_id
   where ${SWEEP_WHERE} and (e.reread_at is null or e.reread_at<now()-interval '${REREAD_SWEEP_RETRY_DAYS} days')
   order by e.reread_at asc nulls first,e.local_date asc,e.id asc limit ${SWEEP_WINDOW}`);
  // The stamp is written once the row is handled, aged by the outcome (see the header
  // comment): 0 days for a finished row, RETRY-1 for a price-only repair with fields
  // still missing, so that row is eligible again tomorrow.
  const stamp=async(id:number,ageDays:number)=>{await db.query("update events set reread_at=now()-make_interval(days=>$2) where id=$1",[id,ageDays]).catch(()=>{});};
  for(const r of rows){
   if(out.checked>=take||Date.now()>deadline)break;
   if(!sweepCanFix(r)){await stamp(r.id,0);out.skipped++;continue;}
   out.checked++;
   const res=await rereadEvent(r.id).catch(():RereadResult=>({ok:false,status:500,error:"reread failed"}));
   if(!res.ok){out.failed++;await stamp(r.id,0);}
   else if("deleted" in res&&res.deleted)out.deleted++;
   else if("fixed" in res&&res.fixed){out.fixed++;await stamp(r.id,(!r.good_to_know||!r.end_at)?REREAD_SWEEP_RETRY_DAYS-1:0);}
   else{out.read++;await stamp(r.id,0);}
  }
 }
 out.left=(await db.query(`select count(*)::int n from events e where ${SWEEP_WHERE}
  and (e.reread_at is null or e.reread_at<now()-interval '${REREAD_SWEEP_RETRY_DAYS} days')`).catch(()=>({rows:[{n:0}]}))).rows[0].n as number;
 return out;
}
