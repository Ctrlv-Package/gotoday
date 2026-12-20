// Weekend Broward's live-music list is a Google Calendar as well as a daily flyer image:
//   https://weekendbroward.com/live-music/ embeds "Live Bands in and around Ft. Lauderdale".
// The flyer image (read by the Instagram reader) is the only place the "$" cover-charge marker
// lives; the calendar feed carries the times and the venue street address the flyer never states.
// So the flyer stays the source of truth for WHICH events exist, and the feed enriches them:
// it only ever ADDS an end time, a street address, and the site's free-entry rule. When the
// feed can't be read, the flyer data stands as before — a missed feed never fails the source.
//
// Count note (Dec 12, 2026): the feed holds 34 events starting in the EST Dec 12 window while
// the site's calendar view shows ~64. The site's expanded calendar (Simple Calendar plugin)
// most likely renders a second calendar too — the page offers a Palm Beach County switch —
// while this feed is Broward-only ("Live Bands in and around Ft. Lauderdale"). That gap is
// NOT reconciled by dropping flyer events: the enrichment logs matched/unmatched per run, and
// an event the feed misses keeps its flyer data. If the site's count is ever re-checked
// (it blocks direct server fetches; the device browser read it fine), compare feed coverage
// against the flyer, which is GoToday's current source of truth for this source.
import {fetchTextBounded} from "../http";
import {parseIcsText} from "./generic";
import type {EventRecord} from "../ingestion/types";
import {slug} from "../ingestion/utils";

export const WEEKEND_BROWARD_USERNAME="weekendbroward";
export const WEEKEND_BROWARD_CALENDAR_ID="e35vjj2nkdo0jh6gakuguv5580@group.calendar.google.com";
export const WEEKEND_BROWARD_ICS_URL=`https://calendar.google.com/calendar/ical/${encodeURIComponent(WEEKEND_BROWARD_CALENDAR_ID)}/public/basic.ics`;
export const WEEKEND_BROWARD_TZ="America/New_York";
/** The public feed is the whole calendar back to 2014 (~35 MB, Dec 2026). Cap it well above that. */
export const WEEKEND_BROWARD_MAX_BYTES=64*1024*1024;

const FEED_TTL_MS=4*3600e3;
let feedCache:{at:number;start:string;end:string;events:EventRecord[]}|null=null;

/** The public .ics, parsed to EventRecords in the ingest window. Fetched once per run (cached
 *  for a few hours); any failure throws and the caller keeps the flyer data. Google rate-limits
 *  this endpoint (429) when the same IP pulls the 35 MB file too often — the fetch retries
 *  429/5xx with backoff, and the caller must treat a failure as "feed unavailable", not an error. */
export async function fetchWeekendBrowardFeed(startDate:string,endDate:string):Promise<EventRecord[]>{
 if(feedCache&&Date.now()-feedCache.at<FEED_TTL_MS&&feedCache.start===startDate&&feedCache.end===endDate)return feedCache.events;
 const text=await fetchTextBounded(WEEKEND_BROWARD_ICS_URL,{maxBytes:WEEKEND_BROWARD_MAX_BYTES,timeoutMs:60000,tries:2});
 const events=parseIcsText(text,{url:WEEKEND_BROWARD_ICS_URL,source:"Weekend Broward · Instagram",idPrefix:"wb-cal",city:"Fort Lauderdale, FL",venue:"Weekend Broward",tz:WEEKEND_BROWARD_TZ},startDate,endDate);
 feedCache={at:Date.now(),start:startDate,end:endDate,events};
 return events;
}

/** "Switch n Whisky at Cagney's House of Rock in Davie" -> "Switch n Whisky". */
export function bandFromSummary(summary:string):string{
 return summary.split(/\s+at\s+/i)[0].trim();
}

function venueMatches(a:string,b:string):boolean{
 const x=slug(a||""),y=slug(b||"");
 if(!x||!y)return false;
 if(x.includes(y)||y.includes(x))return true;   // "Cagney's House of Rock" vs "… Rock Saloon"
 const words=(s:string)=>new Set(s.split("-").filter(w=>w.length>2&&!/^(the|house|saloon|bar|grill|tavern|pub|lounge|club|cafe|restaurant)$/.test(w)));
 const wx=words(x),wy=words(y);let hit=0;for(const w of wx)if(wy.has(w))hit++;
 return hit>=2;
}

/** Same local date, same band, same venue. Prefer a start-time match when several feed events
 *  share a band + venue (a band playing two sets, or two nights in a row). */
export function matchFeedEvent(feed:EventRecord[],e:EventRecord):EventRecord|undefined{
 const band=slug(e.title||"");
 const cands=feed.filter(f=>f.date===e.date&&slug(bandFromSummary(f.title))===band&&venueMatches(f.venue,e.venue));
 if(!cands.length)return undefined;
 if(cands.length===1)return cands[0];
 return cands.find(f=>f.time===e.time)||cands[0];
}

/** "Cagney's House of Rock Saloon, 5981 S University Dr, Davie, FL 33328" -> "5981 S University Dr,
 *  Davie, FL 33328". A LOCATION that is only a venue name (no street number) yields nothing. */
export function streetAddress(f:EventRecord):string|undefined{
 const addr=(f.address||"").trim();if(!addr||!/\d/.test(addr))return undefined;
 let a=addr;
 const v=(f.venue||"").trim();
 if(v&&a.toLowerCase().startsWith(v.toLowerCase()))a=a.slice(v.length).replace(/^,\s*/,"");
 a=a.replace(/,\s*(USA|US|United States)\s*$/i,"").trim();
 return /\d/.test(a)?a:undefined;
}

export type WeekendBrowardEnrichment={matched:number;unmatched:string[];freed:number;feedEvents:number};

/** Enrich flyer-read Weekend Broward events in place; returns what changed, for the ingest log.
 *  The feed only ever ADDS: a missing end time, a missing street address. It never overwrites a
 *  flyer-sourced field, and an event the feed misses keeps its flyer data untouched.
 *  The free call needs no feed match: the site's own rule is "All venues offer FREE entry unless
 *  otherwise indicated", and "$" on the flyer line means a cover charge or ticket. The reader
 *  states a price when the flyer shows one and marks an event paid (a "Paid" tag) when the
 *  flyer says tickets/cover — so no price and no paid marker means the line carried no "$":
 *  free entry, not an unknown to default to Paid. */
export function enrichWeekendBrowardEvents(events:EventRecord[],feed:EventRecord[]):WeekendBrowardEnrichment{
 let matched=0,freed=0;const unmatched:string[]=[];
 for(const e of events){
  const f=matchFeedEvent(feed,e);
  if(f){matched++;
   if(!e.endTime&&f.endTime&&e.time&&f.endTime>e.time)e.endTime=f.endTime;
   if(!e.address){const a=streetAddress(f);if(a)e.address=a}
  }else unmatched.push(`${e.title} (${e.date})`);
  if(!e.priceText&&!(e.tags||[]).some(t=>/^paid$/i.test(t.trim()))&&e.isFree!==true){
   e.isFree=true;freed++;
   if(!(e.tags||[]).some(t=>/^free$/i.test(t.trim())))e.tags=[...(e.tags||[]),"Free"];
  }
 }
 return{matched,unmatched,freed,feedEvents:feed.length};
}
