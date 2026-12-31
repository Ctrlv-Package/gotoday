import {placeholderVenue} from "../sources/pageCost";
import {sourceEnd} from "./horizon";
import {db} from "../db";
import {activeSources} from "./registry";
import {normalize,discoveryRejection,classifyEventType,dedupeKey,isCancellationNotice} from "./utils";
import {quarantineReasons,autoFix} from "./quarantine";
import {healRecordPhoto,MAX_PHOTO_HEALS_PER_SOURCE} from "../photoBackfill";
import {ensureSchema} from "../schema";
import {validationErrors} from "./validate";
import {geocodeEvent,cityCoords,venueCoords} from "./geocode";
import {zonedToUtc,DEFAULT_TZ} from "../time";
import type {EventRecord,EventSource} from "./types";

async function sourceRow(s:EventSource){const r=await db.query(`insert into sources(name,source_type,base_url,priority,updated_at) values($1,$2,$3,$4,now()) on conflict(name) do update set source_type=excluded.source_type,base_url=excluded.base_url,priority=excluded.priority,updated_at=now() returning id`,[s.name,s.type,s.url,s.priority]);return Number(r.rows[0].id)}
const venueCache=new Map<string,Promise<number|null>>();
function venueRow(e:EventRecord){const k=`${e.venue}|${e.city||""}|${(e.address||"").trim()}`;let p=venueCache.get(k);if(!p){p=venueRowDb(e);venueCache.set(k,p);p.catch(()=>venueCache.delete(k))}return p}
// A venue row is one place: the same name at a different address (a city's default venue "City of Oakland Park" used
// for City Hall and for a park) is a different row, or every event would show the first event's address.
async function venueRowDb(e:EventRecord){if(!e.venue)return null;const addr=(e.address||"").trim()||null;
 const found=await db.query("select id from venues where name=$1 and coalesce(city,'')=coalesce($2,'') and ($3::text is null or coalesce(address,'')=$3) order by (coalesce(address,'')=coalesce($3,'')) desc limit 1",[e.venue,e.city||null,addr]);if(found.rowCount)return Number(found.rows[0].id);const r=await db.query("insert into venues(name,address,city,state,latitude,longitude) values($1,$2,$3,'FL',$4,$5) returning id",[e.venue,e.address||null,e.city||null,e.latitude??null,e.longitude??null]);return Number(r.rows[0].id)}
// Quarantine: a flagged record is saved with status='quarantine' (public queries only read
// status='active') instead of publishing on a guess. A live row is never pulled back by a flag:
// it keeps its status and only records the reason, so a false positive can't empty a page.
// A quarantined row whose flags clear on a later run auto-releases to 'active'.
/** A site source's own placeholder venue ("City of Weston" for a City of Weston event, no address): a real place
 *  read from the event's page on an earlier run (only the morning run opens event pages) is kept, not overwritten. */
function genericVenue(e:EventRecord){return !/ · instagram$/i.test(String(e.source||""))&&placeholderVenue(e)}
// A re-read must never lose a stored photo: a new stored copy wins, an existing stored
// copy beats any external link, and a read with no picture keeps what is there. (An
// Instagram re-read with no picture used to null the /img/ copy outright, and a website
// re-read's external link used to overwrite one.)
export const IMAGE_UPSERT=`case when excluded.image_url like '/img/%' then excluded.image_url when events.image_url like '/img/%' then events.image_url else coalesce(excluded.image_url,events.image_url) end`;
// Prices, photos, descriptions and "Good to know" notes read from event pages (morning run) are kept by later
// runs that don't open pages.
// Exported for the Weekend Broward backfill (lib/weekendBrowardBackfill.ts), which re-saves
// stored rows through this same path — the upsert is what applies an enriched end time,
// street address and Free to a row the reader will never re-read. Callers pass a record
// built from the stored row, so every field round-trips and only the enrichment changes.
export async function saveEvent(sourceId:number,e:EventRecord,tz:string,quarantine?:string|null){const v=await venueRow(e),fingerprint=dedupeKey(e);
 const prev=(await db.query(`select status from events where fingerprint=$1 limit 1`,[fingerprint])).rows[0]?.status as string|undefined;
 const status=!prev||prev==="stale"||prev==="quarantine"?(quarantine?"quarantine":"active"):"active";
 // Every event gets coordinates: exact venue location when known, otherwise its city center.
 // A named place without an address is looked up on the map before falling back to the town's center.
 const pt=Number.isFinite(e.latitude)&&Number.isFinite(e.longitude)?{latitude:e.latitude!,longitude:e.longitude!}:(await venueCoords(e.venue,e.city))||await cityCoords(e.city);
 const start=zonedToUtc(e.date,e.time,tz),end=e.endTime?zonedToUtc(e.date,e.endTime,tz):null;await db.query(`insert into events(source_id,external_id,title,description,start_at,end_at,venue_id,city,category,genre,event_type,tags,is_free,is_family_friendly,is_kids_activity,price_text,image_url,official_url,source_url,fingerprint,age_min,age_max,registration_url,registration_text,recurrence,timezone,local_date,latitude,longitude,status,confidence,quarantine_reason,good_to_know,free_assumed,last_verified_at,updated_at)
values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$35,$36,now(),now())
on conflict(fingerprint) do update set title=excluded.title,description=case when $34 and (excluded.description is null or excluded.description ~* '^official .* event\.$' or length(excluded.description)<40) and length(coalesce(events.description,''))>length(coalesce(excluded.description,'')) then events.description else excluded.description end,start_at=excluded.start_at,end_at=excluded.end_at,venue_id=case when $33 and events.venue_id is not null then events.venue_id else excluded.venue_id end,city=excluded.city,category=excluded.category,genre=excluded.genre,event_type=excluded.event_type,tags=excluded.tags,is_free=case when $34 and excluded.price_text is null and events.price_text is not null then events.is_free else excluded.is_free end,price_text=case when $34 then coalesce(excluded.price_text,events.price_text) else excluded.price_text end,image_url=${IMAGE_UPSERT},official_url=excluded.official_url,source_url=excluded.source_url,age_min=excluded.age_min,age_max=excluded.age_max,registration_url=excluded.registration_url,registration_text=excluded.registration_text,recurrence=excluded.recurrence,timezone=excluded.timezone,local_date=excluded.local_date,latitude=case when $33 and events.venue_id is not null then events.latitude else excluded.latitude end,longitude=case when $33 and events.venue_id is not null then events.longitude else excluded.longitude end,is_family_friendly=excluded.is_family_friendly,is_kids_activity=excluded.is_kids_activity,last_verified_at=now(),updated_at=now(),status=excluded.status,quarantine_reason=excluded.quarantine_reason,good_to_know=case when $34 then coalesce(excluded.good_to_know,events.good_to_know) else excluded.good_to_know end,free_assumed=excluded.free_assumed`,[sourceId,e.id,e.title,e.desc||null,start,end&&end>start?end:null,v,e.city||null,e.category||null,e.genre||null,e.eventType||classifyEventType(e)||"unknown",e.tags||[],!!e.isFree,(e.tags||[]).some(x=>/family/i.test(x)),(e.tags||[]).includes("Kids"),e.priceText||null,e.image||null,e.url,e.sourceUrl||null,fingerprint,e.ageMin??null,e.ageMax??null,e.registrationUrl||null,e.registrationText||null,e.recurrence||null,tz,e.date,pt?.latitude??null,pt?.longitude??null,status,status==="quarantine"?0:100,quarantine||null,genericVenue(e),!/ · instagram$/i.test(String(e.source||"")),e.goodToKnow||null,!!e.freeAssumed]);
 if(e.likes!=null)await db.query("update events set likes=$1 where fingerprint=$2",[e.likes,fingerprint]).catch(()=>{})}
type SourceSummary={source:string;found:number;accepted:number;quarantined:number;rejected:number;status:"success"|"error"|"skipped";rejectionReasons?:any[];error?:string};

const dailyKey=(title:string,venue?:string|null)=>`${title}|${venue||""}`.toLowerCase().replace(/[^a-z0-9|]+/g," ").trim();
// A title this source lists at one place on 12+ different days of the window is the place's daily offering (a museum's
// permanent gallery, its daily show, an exhibit open every day), not an event: it would flood every day's list.
/** The title|venue keys listed on 12+ different days of the raw feed. */
export function dailyOfferingKeys(raw:EventRecord[]):Set<string>{
 const daysOf=new Map<string,Set<string>>();for(const r of raw){const k=dailyKey(r.title,r.venue);const d=daysOf.get(k)||new Set<string>();d.add(r.date);daysOf.set(k,d)}
 return new Set([...daysOf].filter(([,d])=>d.size>=12).map(([k])=>k));
}
/** Whether this record is the source's daily offering at one place. Library sources are exempt — a library class
 *  meeting 3x/week (Weston English Café) is a real program, not a museum's permanent daily exhibit. Same
 *  /librar/i name test as discoveryRejection. */
export function isDailyOffering(item:EventRecord,daily:Set<string>,sourceName:string,platform?:string):boolean{
 return !/librar/i.test(sourceName||"")&&daily.has(dailyKey(item.title,item.venue))&&!/ticketmaster/i.test(platform||"");
}

/** The post-run stale sweep: rows of this source that this run did not re-verify go
 *  'stale' (public pages only read 'active'). The end_at guard is Pedro's rule
 *  (Dec 30, 2026): a row whose run has not ended — its end_at is at or after the
 *  run's start — is NEVER staled by a missed check-in; only its end date passing,
 *  or an explicit cancellation, retires it. (Christmas Wonderland, db-11033470: the
 *  fair ran to Jan 3, but a Dec 30 sweep switched its listings off and its page
 *  became "Event unavailable" while the fair was still on.) */
export const STALE_SWEEP_SQL=`update events set status='stale',updated_at=now() where source_id=$1 and status='active' and last_verified_at < $2 and not (end_at is not null and end_at >= $2)`;

/** Whether this run's stale sweep may fire at all. `accepted` is how many records
 *  this run actually re-verified; `activeRows` is how many active rows the source
 *  holds. A run that re-verified fewer than half of a source's active rows only
 *  read part of the source — a degraded read (e.g. the AI reader's daily quota
 *  ran out mid-run and the read collapsed) — so "not seen this run" must not be
 *  read as "gone": the sweep is skipped and the source's listings stay as they
 *  were. The >3 floor mirrors the zero-records guard in runSource: a small source
 *  is allowed to shrink on a healthy read. */
export function staleSweepAllowed(accepted:number,activeRows:number):boolean{
 if(accepted<=0)return false;
 if(activeRows>3&&accepted<activeRows/2)return false;
 return true;
}

/** Ingest one source. `getRaw` fetches its records (or returns records fetched elsewhere). */
export async function runSource(s:EventSource,getRaw:()=>Promise<EventRecord[]>):Promise<SourceSummary>{
 await ensureSchema();
 const sourceId=await sourceRow(s),run=await db.query("insert into ingestion_runs(source_id) values($1) returning id",[sourceId]),runId=Number(run.rows[0].id);
 let found=0,accepted=0,quarantined=0,rejected=0;
 try{
  const runStarted=new Date();
  const raw=await getRaw();
  found=raw.length;
  // An Instagram account with no upcoming events is normal; a calendar feed returning nothing usually means it broke.
  // Riverwalk's own calendar often goes empty between seasons (its Instagram covers it), so zero is fine there too.
  // Zero events usually means a calendar broke — unless it's a small calendar that only ever has a few
  // (e.g. a city with 1 listing that just passed). Those are fine.
  if(found===0&&s.platform!=="instagram"&&s.platform!=="riverwalk"){
   const n=(await db.query("select count(*)::int as n from events where source_id=$1 and status='active'",[sourceId])).rows[0]?.n??0;
   if(n>3)throw new Error("Source returned zero records; treating as ingestion failure instead of success");
  }
  const daily=dailyOfferingKeys(raw);
  // Titles rejected by hand in the review queue stay rejected: every date, every future read of this source.
  const noKey=(t:string)=>String(t||"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
  await db.query("create table if not exists rejected_titles(source_id bigint not null,title_key text not null,created_at timestamptz default now(),primary key(source_id,title_key))").catch(()=>{});
  const handRejected=new Set<string>((await db.query("select title_key from rejected_titles where source_id=$1",[sourceId]).catch(()=>({rows:[]} as any))).rows.map((r:any)=>r.title_key));
  const good:EventRecord[]=[];
  for(const item of raw){
   if(handRejected.size&&(handRejected.has(noKey(item.title))||handRejected.has(noKey(normalize(item).title)))){rejected++;continue}
   if(isDailyOffering(item,daily,s.name,s.platform)){rejected++;await db.query("insert into rejected_events(source_id,ingestion_run_id,raw_title,raw_data,rejection_reason) values($1,$2,$3,$4,$5)",[sourceId,runId,item.title,JSON.stringify({date:item.date,url:item.url}),"not-discovery:daily-attraction"]);continue}
   const e=normalize(item);e.eventType=classifyEventType(e);
   // A cancellation notice is not an event: never publish it, on any source. (See
   // isCancellationNotice — "No Mid-Week Services TONIGHT", Plantation Baptist,
   // Dec 23 2026, db-10260077, reached the feed because the webpage reader missed it.)
   if(isCancellationNotice(e.title,e.desc)){rejected++;await db.query("insert into rejected_events(source_id,ingestion_run_id,raw_title,raw_data,rejection_reason) values($1,$2,$3,$4,$5)",[sourceId,runId,e.title,JSON.stringify({date:e.date,time:e.time,url:e.url,venue:e.venue,city:e.city}),"cancelled"]);continue}
   const errors=validationErrors(e),why=discoveryRejection(e);
   if(why)errors.push(`not-discovery:${why}`);
   if(errors.length){rejected++;await db.query("insert into rejected_events(source_id,ingestion_run_id,raw_title,raw_data,rejection_reason) values($1,$2,$3,$4,$5)",[sourceId,runId,e.title,JSON.stringify({date:e.date,time:e.time,url:e.url,venue:e.venue,city:e.city}),Array.from(new Set(errors)).join(",")]);continue}
   good.push(e);
  }
  // Self-heal: a website source's photo is an external link, which /me never shows and
  // which can break — store our own small copy when the event has none yet. Bounded
  // per run; a heal never fails the source.
  let heals=0;
  for(const e of good){
   if(heals>=MAX_PHOTO_HEALS_PER_SOURCE)break;
   try{
    if(await healRecordPhoto(e,async fp=>(await db.query("select image_url from events where fingerprint=$1 limit 1",[fp])).rows[0]??null))heals++;
   }catch{}
  }
  for(let i=0;i<good.length;i+=5){const batch=good.slice(i,i+5);
   await Promise.all(batch.map(async e=>{const g=autoFix(await geocodeEvent(e)),reasons=quarantineReasons(g);
    if(reasons.length)quarantined++;else accepted++;await saveEvent(sourceId,g,s.timezone||DEFAULT_TZ,reasons.length?reasons.join(","):null)}))}
  // Only a successful refresh may mark this source's older events as stale — and
  // only a complete one: a degraded read skips the sweep (and says so) instead of
  // switching off everything it failed to re-read.
  if(accepted>0){
   const activeRows=(await db.query("select count(*)::int as n from events where source_id=$1 and status='active'",[sourceId])).rows[0]?.n??0;
   if(staleSweepAllowed(accepted,activeRows))await db.query(STALE_SWEEP_SQL,[sourceId,runStarted]);
   else console.log(`ingestion ${s.name}: stale sweep skipped — degraded read (accepted ${accepted} of ${activeRows} active rows)`);
  }
  await db.query("update ingestion_runs set finished_at=now(),status='success',records_found=$1,records_accepted=$2,records_rejected=$3 where id=$4",[found,accepted,rejected,runId]);
  await applyCardFixes(sourceId).catch(()=>{});   // fixes set by hand (a card's real page, its registration) outlive every re-read
  await db.query("update sources set last_success_at=now(),last_error=null,updated_at=now() where id=$1",[sourceId]);
  const reasons=await db.query("select rejection_reason,count(*)::int as count,(array_agg(left(raw_title,90)))[1:4] as examples from rejected_events where ingestion_run_id=$1 group by rejection_reason order by count(*) desc",[runId]);
  return{source:s.name,found,accepted,quarantined,rejected,status:"success",rejectionReasons:reasons.rows};
 }catch(err){
  const msg=err instanceof Error?err.message:String(err);
  // Hitting Instagram's hourly limit isn't the source's fault: skip it this time, keep its last good status.
  if(/^Instagram rate limit/.test(msg)){
   await db.query("update ingestion_runs set finished_at=now(),status='skipped',error_message=$1 where id=$2",[msg,runId]);
   return{source:s.name,found:0,accepted:0,quarantined:0,rejected:0,status:"skipped",error:msg};
  }
  await db.query("update ingestion_runs set finished_at=now(),status='error',records_found=$1,records_accepted=$2,records_rejected=$3,error_message=$4 where id=$5",[found,accepted,rejected,msg,runId]);
  await db.query("update sources set last_error_at=now(),last_error=$1,updated_at=now() where id=$2",[msg,sourceId]);
  return{source:s.name,found,accepted,quarantined,rejected,status:"error",error:msg};
 }
}

export async function persistIngestion(startDate:string,endDate:string,only?:string){
 const list=(await activeSources()).filter(s=>!only||s.name.toLowerCase()===only.toLowerCase());
 if(only&&list.length===0)throw new Error(`Unknown, paused, or remote-only source: ${only}`);
 const summary:SourceSummary[]=[];
 for(const s of list)summary.push(await runSource(s,()=>s.fetch(startDate,sourceEnd(s,endDate))));
 return summary;
}


/** Fixes set by hand for things a source doesn't publish: the event's real page (an Eventbrite link a district calendar
 *  never mentions) and its registration notice. Matched by source + title + date, so they survive every re-read. */
export async function ensureCardFixes(){
 await db.query(`create table if not exists card_fixes(source_id bigint not null,title text not null,local_date date not null,
  official_url text,registration_url text,registration_text text,updated_at timestamptz default now(),primary key(source_id,title,local_date))`);
}
export async function applyCardFixes(sourceId?:number){
 await ensureCardFixes();
 return (await db.query(`update events e set official_url=coalesce(f.official_url,e.official_url),registration_url=coalesce(f.registration_url,e.registration_url),
  registration_text=coalesce(f.registration_text,e.registration_text),updated_at=now()
  from card_fixes f where f.source_id=e.source_id and f.title=e.title and f.local_date=e.local_date and ($1::bigint is null or e.source_id=$1)
  and (e.official_url is distinct from coalesce(f.official_url,e.official_url) or e.registration_url is distinct from coalesce(f.registration_url,e.registration_url)
   or e.registration_text is distinct from coalesce(f.registration_text,e.registration_text))`,[sourceId??null])).rowCount;
}
