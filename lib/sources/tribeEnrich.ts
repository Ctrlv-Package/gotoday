// Bonnet House and CMON run WordPress "The Events Calendar" (Tribe). Their .ics exports carry
// everything the flyer lacks — end times, street addresses, descriptions with prices, ticket
// links, event pages — with one trap: Tribe labels local wall times TZID=UTC on both sites.
// Verified against the Tribe REST API Dec 12, 2026: the "Oil/Acrylic Painting Workshop" is
// 09:30 local (REST start_date "2027-01-12 09:30:00"), not 04:30 EST as a UTC reading would
// give; CMON's "Noon Year's Eve" is 10:00–13:00 local, not 05:00–08:00. The labels are
// rewritten to the feed's zone before the shared parser reads them; without the rewrite the
// enrichment would stamp wrong end times. (The REST API was the cross-check, not the feed:
// it returns no venue address for CMON — venue [] — while the .ics carries the full address.)
// The .ics is windowed per month on CMON (default fetch: 3 events; tribe-bar-date=2026-12-01:
// 4), so every month in the ingest window is fetched and the results deduped by record id.
import {fetchRetry} from "../http";
import {parseIcsText} from "./generic";
import type {GenericCfg} from "./generic";
import type {EventRecord} from "../ingestion/types";
import type {FeedEvent} from "./feedEnrich";

export const BONNET_HOUSE_USERNAME="bonnethouse";
export const CMON_USERNAME="childrensmuseumofnaples";
export const BONNET_HOUSE_ICS_URL="https://www.bonnethouse.org/?post_type=tribe_events&ical=1&eventDisplay=list";
export const CMON_ICS_URL="https://www.cmon.org/calendar/?ical=1";
const TZ="America/New_York";
const UA={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"};

const BONNET_CFG:GenericCfg={url:BONNET_HOUSE_ICS_URL,source:"Bonnet House Museum & Gardens · Instagram",idPrefix:"bh-tribe",city:"Fort Lauderdale, FL",venue:"Bonnet House Museum & Gardens",tz:TZ};
const CMON_CFG:GenericCfg={url:CMON_ICS_URL,source:"Golisano Children's Museum of Naples · Instagram",idPrefix:"cmon-tribe",city:"Naples, FL",venue:"Golisano Children's Museum of Naples",tz:TZ};

/** Tribe labels local wall times TZID=UTC on these two sites: rewrite the label (DTSTART/DTEND
 *  lines only) so the shared parser reads them as local. Verified against the REST API. */
export function tribeIcsLocal(text:string):string{
 return text.replace(/^(DTSTART|DTEND);TZID=UTC:/gm,"$1;TZID=America/New_York:");
}

function monthsIn(startDate:string,endDate:string):string[]{
 const out:string[]=[];let y=+startDate.slice(0,4),m=+startDate.slice(5,7);
 const ey=+endDate.slice(0,4),em=+endDate.slice(5,7);
 while(y<ey||(y===ey&&m<=em)){out.push(`${y}-${String(m).padStart(2,"0")}-01`);m++;if(m>12){m=1;y++}}
 return out;
}

/** The default fetch plus one fetch per month in the window, deduped by record id. The default
 *  fetch is the feed: if it fails, the throw stands and the caller keeps the flyer data. A
 *  single month page failing must not lose the rest, so those are best-effort. The monthly
 *  pages are also bounded by `deadlineMs` (a wall-clock ingest deadline): a stalled page used
 *  to cost ~121.5 s (two 60 s tries plus backoff) and could push the whole source past the
 *  300 s ingest limit, losing the already-built flyer events because runSource only persists
 *  after getRaw() returns (Codex P2, Dec 13, 2026). Paging stops when the deadline is gone,
 *  and one monthly fetch can never take more than the time left. */
export async function fetchTribeIcsFeed(baseUrl:string,cfg:GenericCfg,startDate:string,endDate:string,deadlineMs=Infinity):Promise<EventRecord[]>{
 const urls=[baseUrl,...monthsIn(startDate,endDate).map(mo=>`${baseUrl}${baseUrl.includes("?")?"&":"?"}tribe-bar-date=${mo}`)];
 const seen=new Set<string>(),out:EventRecord[]=[];
 for(let i=0;i<urls.length;i++){
  const u=urls[i];
  let r:Response;
  try{
   if(i===0){
    r=await fetchRetry(u,{headers:{...UA,Accept:"text/calendar,*/*"},cache:"no-store"},2,60000);
   }else{
    const left=deadlineMs-Date.now();
    if(left<=0){console.log(`tribe ics month paging stopped: ingest deadline reached (${u})`);break}
    r=await fetchRetry(u,{headers:{...UA,Accept:"text/calendar,*/*"},cache:"no-store"},1,Math.max(100,Math.min(left,60000)));
   }
  }catch(e){if(i===0)throw e;console.log(`tribe ics month page unavailable (${u}): ${String((e as any)?.message||e).slice(0,120)}`);continue}
  if(!r.ok){if(i===0)throw new Error(`HTTP ${r.status} from ${new URL(u).host}`);console.log(`tribe ics month page HTTP ${r.status} (${u})`);continue}
  for(const rec of parseIcsText(tribeIcsLocal(await r.text()),cfg,startDate,endDate)){
   if(seen.has(rec.id))continue;seen.add(rec.id);out.push(rec);
  }
 }
 return out;
}

function toFeed(rec:EventRecord,cfg:GenericCfg):FeedEvent{
 return{title:rec.title,date:rec.date,time:rec.time,endTime:rec.endTime,venue:rec.venue,address:rec.address,
  desc:rec.desc===`${cfg.source} event.`?undefined:rec.desc,url:/^https?:/.test(rec.url||"")&&!/instagram\.com|ical=1|\.ics(\?|#|$)/i.test(rec.url)?rec.url:undefined,
  image:rec.image,tags:rec.tags};
}

/** Bonnet House's feed mixes true events (concerts, exhibits, family days) with recurring
 *  classes/workshops (Adult Classes). A flyer event about a class keeps its flyer data: the
 *  feed is only consulted for the public events. */
export function bonnetRecordsToFeed(records:EventRecord[]):FeedEvent[]{
 return records.filter(r=>!r.tags.some(t=>/class/i.test(t))&&!/workshop/i.test(r.title)).map(r=>toFeed(r,BONNET_CFG));
}

export async function fetchBonnetHouseFeed(startDate:string,endDate:string,deadlineMs=Infinity):Promise<FeedEvent[]>{
 return bonnetRecordsToFeed(await fetchTribeIcsFeed(BONNET_HOUSE_ICS_URL,BONNET_CFG,startDate,endDate,deadlineMs));
}

/** "Museum Closed" is a closure notice, not an event: it must never match a flyer event. */
export function cmonRecordsToFeed(records:EventRecord[]):FeedEvent[]{
 return records.filter(r=>!/closed|cancelled/i.test(r.title)).map(r=>toFeed(r,CMON_CFG));
}

export async function fetchCmonFeed(startDate:string,endDate:string,deadlineMs=Infinity):Promise<FeedEvent[]>{
 return cmonRecordsToFeed(await fetchTribeIcsFeed(CMON_ICS_URL,CMON_CFG,startDate,endDate,deadlineMs));
}
