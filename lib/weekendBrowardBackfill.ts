import {db} from "./db";
import {saveEvent} from "./ingestion/persist";
import {fetchWeekendBrowardFeed,enrichWeekendBrowardEvents,matchFeedEvent} from "./sources/weekendBroward";
import {localParts,DEFAULT_TZ} from "./time";
import type {EventRecord} from "./ingestion/types";

// Weekend Broward calendar backfill — the PR #91 enrichment, for rows the reader
// will never re-read.
//
// The enrichment only runs on events parsed from the latest 15 posts per account in
// the current run (lib/sources/instagram.ts), so a flyer older than that window never
// gets its end time, street address, or Free — Switch n Whisky (db-8610614, flyer
// ~Dec 11–12, fix merged Dec 20) will never flip on its own. This backfill re-runs
// the same feed + match + enrich over the stored rows and upserts the result through
// the existing saveEvent path, which already supports all three (end_at set
// unconditionally on conflict, is_free from the new record, the street address
// through the venues table). A row flips as a side effect of the class-wide fix,
// never as a one-event patch.
//
// Candidates are stored Weekend Broward rows missing an end time, a street address,
// or Free — active or stale. Stale here means "not re-read lately", not "cancelled":
// the reader's latest-15 window drops a row long before its event passes, so a stale
// row is one the source stopped re-reading. The backfill re-verifies it against the
// calendar feed, and only a feed-matched row is re-saved (which re-activates it
// through saveEvent's status logic); a row the feed doesn't match is left untouched.
// Bounded per run (attempt cap + time budget) and recorded once enriched, so a fixed
// row is never retried; a feed failure or a non-match never fails the run.

export const WB_SOURCE_NAME="Weekend Broward · Instagram";
/** Rows re-saved per run. The backlog drains over runs; most rows need one pass. */
export const MAX_WB_BACKFILLS_PER_RUN=20;
export const MAX_WB_BACKFILL_MS=20000;

export async function ensureWeekendBrowardBackfills(){
 await db.query(`create table if not exists weekend_broward_backfills(event_id bigint primary key, fixed_at timestamptz default now())`);
}

/** A stored row as the record the reader would have built for it: every field
 *  round-trips through saveEvent, so only the enrichment changes. Midnight means
 *  the source never stated a time (the list route's allDay rule): the feed must not
 *  add an end time to a time-less record, as on the fresh path. */
function recordFromRow(r:any):EventRecord{
 const tz=r.timezone||DEFAULT_TZ;
 const start=localParts(new Date(r.start_at),tz);
 const time=start.time==="00:00:00"?"":start.time;
 const end=r.end_at?localParts(new Date(r.end_at),tz):null;
 return{id:r.external_id||`wb-backfill-${r.id}`,title:r.title,city:r.city||"",venue:r.venue||"",date:r.local_date,time,
  endTime:end&&end.time!=="00:00:00"?end.time:undefined,
  url:r.official_url||"",sourceUrl:r.source_url||undefined,image:r.image_url||undefined,
  category:r.category||"Local",genre:r.genre||"",desc:r.description||"",tags:[...(r.tags||[])],
  emoji:"📍",source:WB_SOURCE_NAME,priceText:r.price_text||undefined,
  isFree:r.is_free===true?true:undefined,freeAssumed:r.free_assumed===true?true:undefined,
  ageMin:r.age_min??undefined,ageMax:r.age_max??undefined,
  registrationUrl:r.registration_url||undefined,registrationText:r.registration_text||undefined,
  recurrence:r.recurrence||undefined,latitude:r.latitude!=null?Number(r.latitude):undefined,
  longitude:r.longitude!=null?Number(r.longitude):undefined,likes:r.likes??undefined,
  goodToKnow:r.good_to_know||undefined,eventType:r.event_type||undefined,
  address:r.venue_address||undefined};
}

export async function backfillWeekendBroward():Promise<{fixed:number;skipped:number;failed:number}>{
 const out={fixed:0,skipped:0,failed:0};
 const t0=Date.now();
 try{await ensureWeekendBrowardBackfills()}catch(e:any){console.log(`weekend broward backfill: ${e?.message||e}`);return out}
 let sourceId:number|null=null;
 try{sourceId=(await db.query("select id from sources where name=$1",[WB_SOURCE_NAME])).rows[0]?.id??null}catch{}
 if(!sourceId){console.log("weekend broward backfill: no Weekend Broward source");return out}
 let rows:any[]=[];
 try{
  rows=(await db.query(`select e.id,e.external_id,e.title,e.description,e.start_at,e.end_at,e.local_date::text as local_date,e.timezone,e.city,e.category,e.genre,e.event_type,e.tags,e.is_free,e.free_assumed,e.price_text,e.image_url,e.official_url,e.source_url,e.age_min,e.age_max,e.registration_url,e.registration_text,e.recurrence,e.latitude,e.longitude,e.likes,e.good_to_know,v.name as venue,v.address as venue_address
   from events e join sources s on s.id=e.source_id left join venues v on v.id=e.venue_id
   where s.name=$1 and e.status in ('active','stale') and v.id is not null
   and (e.end_at is null or v.address is null or v.address='' or e.is_free is distinct from true)
   and not exists (select 1 from weekend_broward_backfills b where b.event_id=e.id)
   order by e.local_date desc, e.id asc limit 60`,[WB_SOURCE_NAME])).rows;
 }catch(e:any){console.log(`weekend broward backfill: ${e?.message||e}`);return out}
 if(!rows.length)return out;
 // The feed must cover every candidate date: the calendar carries the end time and
 // the street address the flyer never states. One fetch per run (cached 4h per window).
 const dates=rows.map(r=>r.local_date).sort();
 let feed:EventRecord[]=[];
 try{feed=await fetchWeekendBrowardFeed(dates[0],dates[dates.length-1])}catch(e:any){console.log(`weekend broward backfill: feed unavailable (${String(e?.message||e).slice(0,200)}); rows kept`);out.failed=rows.length;return out}
 const record=async(id:number)=>{await db.query("insert into weekend_broward_backfills(event_id) values($1) on conflict(event_id) do nothing",[id]).catch(()=>{})};
 const recs=rows.map(r=>({row:r,rec:recordFromRow(r)}));
 let matched=0,freed=0;const unmatchedNames:string[]=[];
 let attempts=0;
 for(const {row,rec} of recs){
  if(attempts>=MAX_WB_BACKFILLS_PER_RUN||Date.now()-t0>MAX_WB_BACKFILL_MS)break;
  try{
   if(!matchFeedEvent(feed,rec)){unmatchedNames.push(`${rec.title} (${rec.date})`);out.failed++;continue}
   matched++;
   const wasFree=rec.isFree===true,wasEnd=rec.endTime,wasAddr=rec.address,wasTags=rec.tags.join("|");
   enrichWeekendBrowardEvents([rec],feed);
   // The site rule verified the row free — the assumed-Free warning must go with it
   // (the fresh path never sets freeAssumed on these rows: the reader doesn't).
   if(rec.isFree===true&&!wasFree){freed++;rec.freeAssumed=false}
   const changed=rec.endTime!==wasEnd||rec.address!==wasAddr||rec.isFree!==wasFree||(rec.freeAssumed||undefined)!==(row.free_assumed===true?true:undefined)||rec.tags.join("|")!==wasTags;
   if(!changed){await record(row.id);out.skipped++;continue}
   attempts++;
   await saveEvent(sourceId,rec,row.timezone||DEFAULT_TZ);
   await record(row.id);out.fixed++;
  }catch(e:any){console.log(`weekend broward backfill db-${row.id}: ${e?.message||e}`);out.failed++}
 }
 console.log(`weekend broward backfill: ${feed.length} feed events in window, ${matched}/${recs.length} stored rows matched${unmatchedNames.length?` (unmatched: ${unmatchedNames.join("; ")})`:""}, ${freed} marked free by the site rule`);
 return out;
}
