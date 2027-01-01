import {decodeEntities} from "../../../lib/html";
import { db } from "../../../lib/db";
import { facetsFor, cleanAges, displayTags, settingFor, isPaid, BIG_SQL, diningNotFree, feeInText } from "../../../lib/facets";
import { NextRequest, NextResponse } from "next/server";
import { ensureSchemaSoft } from "../../../lib/schema";
import { cityCoords } from "../../../lib/ingestion/geocode";
import { zipCoords, zipPlaceName } from "../../../lib/zipLookup";
import { buildKeywordFilter } from "../../../lib/searchFilter";
import { discoveryRejection, cleanStaleDates } from "../../../lib/ingestion/utils";
import { venueAdmissionPrice, applyTicketedVenue } from "../../../lib/venueAdmission";
import { bestPicture } from "../../../lib/pictures";
import { choosePlace } from "../../../lib/places";
import { sameEvent, familyPictures, familyKey, shareProductionEvidence } from "../../../lib/copies";
import { loveStatsFor } from "../../../lib/love";
import { cardVerdict, publicVerdict } from "../../../lib/votes";
import { eventsCacheKey, eventsCacheGet, eventsCacheSet } from "../../../lib/eventsCache";
import { sameEventCard, words, town } from "../../../lib/sameCard";
import { stockPicture } from "../../../lib/stockPhotos";
import { existingImageKeys } from "../../../lib/images";
import { localParts, todayIn, DEFAULT_TZ } from "../../../lib/time";
import { CITY_COORDS, milesBetween as miles } from "../../../lib/cities";

function decodeHtml(s:string){return decodeEntities(s)}
function collapseKey(title:string,date:string){return [title.toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9]+/g," ").trim(),date].join("|")}

/** A listing request does the whole dedup/picture pipeline; 60s is the ceiling for it
 *  (Vercel Pro allows up to 300s, but a search that takes a minute is already broken). */
export const maxDuration=60;
/** Does GoToday cover this area at all? (any upcoming event within ~60 miles) */
async function covered(lat:number,lng:number,today:string){
 const dLat=60/69,dLng=60/(69*Math.cos(lat*Math.PI/180));
 const {rows}=await db.query(`select 1 from events where status='active' and local_date between $1::date and $1::date+45 and latitude between $2 and $3 and longitude between $4 and $5 limit 1`,[today,lat-dLat,lat+dLat,lng-dLng,lng+dLng]);
 return rows.length>0;
}

/** Date window for a range, from the searcher's own "today" (sent by the browser) or Eastern time. */
function windowDates(range:string,today:string){
 const base=new Date(today+"T12:00:00Z"),ymd=(d:Date)=>d.toISOString().slice(0,10);let s=new Date(base),e=new Date(base);
 // A specific day ("2026-10-21"), up to 60 days ahead.
 if(/^\d{4}-\d{2}-\d{2}$/.test(range)){const d=new Date(range+"T12:00:00Z"),days=(d.getTime()-base.getTime())/864e5;if(days>=0&&days<=60){s=d;e=new Date(d)}}
 // Big events look further ahead: the next 7 or 30 days.
 if(range==="next7"||range==="next30"){e.setUTCDate(e.getUTCDate()+(range==="next7"?6:29))}
 if(range==="tomorrow"){s.setUTCDate(s.getUTCDate()+1);e=new Date(s)}
 // Weekend = Saturday and Sunday (any other day can be picked from "Pick day").
 if(range==="weekend"){const day=base.getUTCDay(),n=day===6?7:(6-day+7)%7||7;s.setUTCDate(s.getUTCDate()+n);e=new Date(s);e.setUTCDate(e.getUTCDate()+1)}
 // This weekend (Popular): on a weekday the coming Sat–Sun; on Saturday today and tomorrow; on Sunday just today.
 if(range==="thisweekend"){const day=base.getUTCDay();s=new Date(base);if(day>=1&&day<=5)s.setUTCDate(s.getUTCDate()+(6-day));e=new Date(s);if(s.getUTCDay()===6)e.setUTCDate(e.getUTCDate()+1)}
 return{startDate:ymd(s),endDate:ymd(e)};
}
const TM_JUNK=/^(luxury|premium|club)\s*(&|and)?\s*suites?\b|\bsuites?:|\bparking\b|\b(pregame|stadium|ballpark|behind the scenes) tours?\b/i;

/** Two listings of the same event: keep the first, fill its gaps (photo, real description, facets) from the other. */
const thinDesc=(d:string)=>!d||/^Official .* event\.$/.test(d)||d.length<40;
export function mergeCopy(keep:any,other:any){
 const m={...keep};
 // The organizer's stated cost settles it for all copies: a stated "Free" beats a flyer reading's "not free" guess,
 // and a stated price beats anything else.
 const stated=keep.statedCost==="paid"||other.statedCost==="paid"?"paid":keep.statedCost==="free"||other.statedCost==="free"?"free":null;
 if(stated==="free"){keep={...keep,paid:false};other={...other,paid:false};m.paid=false;m.statedCost="free";m.isFree=true;
  if(!(m.facets||[]).includes("Free"))m.facets=[...(m.facets||[]),"Free"];if(!m.priceText)m.priceText=keep.priceText||other.priceText}
 if(stated==="paid"){m.paid=true;m.statedCost="paid";if(!m.priceText||!/\$/.test(m.priceText))m.priceText=[keep.priceText,other.priceText].find((x:any)=>/\$/.test(x||""))}
 // Copies of one event: if any of them shows a price, the event isn't free (a city calendar that just doesn't
 // mention the $5 doesn't make it free).
 if(keep.paid||other.paid){m.paid=true;m.isFree=false;m.facets=(m.facets||[]).filter((f:string)=>f!=="Free");other={...other,facets:(other.facets||[]).filter((f:string)=>f!=="Free"),isFree:false}}
 if(!m.image&&other.image)m.image=other.image;
 // A calendar listing without a time ("all day") takes the time another copy states (the city's post: 6–8 PM).
 if(!m.time&&other.time){m.time=other.time;m.live=other.live;m.over=other.over}
 m._places=[...(keep._places||[]),...(other._places||[])];
 m._likes=Math.max(keep._likes||0,other._likes||0);m._series=[...new Set([...(keep._series||[]),...(other._series||[])])];
 m._pics=[...(keep._pics||[]),...(other._pics||[])];
 if(thinDesc(m.desc)&&!thinDesc(other.desc||""))m.desc=other.desc;
 // A copy's labels fill gaps, but "Kids"/"Family" never move onto a listing whose own ages say teens or adults.
 // Nor onto a stage production: when one copy names a theater and reads not-for-kids, a city copy's default guess
 // doesn't override it.
 const grown=(m.ageMin??0)>=13;
 const fam=(x:any)=>(x.facets||[]).some((f:string)=>f==="Kids"||f==="Family");
 const stage=[keep,other].some((x:any)=>!fam(x)&&/\b(playhouse|players|repertory|theat(er|re)|performing arts)\b/i.test(`${x.venue||""} ${x.source||""}`)&&!/library|youth|kids|children|junior|tada|school/i.test(`${x.venue||""} ${x.source||""}`));
 m.facets=[...new Set([...(m.facets||[]),...(other.facets||[]).filter((f:string)=>!((grown||stage)&&(f==="Kids"||f==="Family")))])];
 if(stage)m.facets=m.facets.filter((f:string)=>f!=="Kids"&&f!=="Family");
 if(!(m.labels||[]).length&&(other.labels||[]).length)m.labels=other.labels;
 if(!m.isFree&&other.isFree&&!m.paid)m.isFree=true;
 // Assumed-Free is a property of the merged listing, not of either copy alone: a stated price on
 // either copy, or a verified Free on either copy, clears it. Two assumed-Free copies stay assumed.
 const confidentFree=m.statedCost==="free"||(keep.isFree&&!keep.freeAssumed)||(other.isFree&&!other.freeAssumed);
 m.freeAssumed=!m.paid&&!confidentFree&&(keep.freeAssumed||other.freeAssumed)||undefined;
 if(m.ageMin==null&&other.ageMin!=null){m.ageMin=other.ageMin;m.ageMax=other.ageMax}
 return m;
}

export async function GET(request:NextRequest){
 // The finished answer is kept in memory for a minute (lib/eventsCache.ts): the same
 // search inside the minute skips the whole pipeline below. Serving it to anyone is
 // safe because this route's answer is the same for every visitor — it never reads
 // the session. The counts it carries are totals across everyone (how many people
 // saved an event), never the requesting person's own state; your saves, loves and
 // votes load separately through /api/me and the page merges them in. If per-user
 // fields ever join this payload, this cache must go, or be keyed by user.
 const key=eventsCacheKey(request.nextUrl.searchParams);
 const hit=eventsCacheGet(key) as {body:any;cacheControl:string|null}|null;
 if(hit)return NextResponse.json(hit.body,hit.cacheControl?{headers:{"cache-control":hit.cacheControl}}:undefined);
 const built=await buildEventsResponse(request);
 if(built.cacheable)eventsCacheSet(key,{body:built.body,cacheControl:built.cacheControl});
 return NextResponse.json(built.body,built.cacheControl?{headers:{"cache-control":built.cacheControl}}:undefined);
}

/** One search's answer, built by the full dedup/picture pipeline. Split from GET so
 *  the finished body can be cached as a whole. `cacheable` is false for the one
 *  answer that must never be replayed: a ZIP lookup that failed because the lookup
 *  service didn't answer — caching that would stretch a momentary hiccup into a
 *  minute of "unavailable" for that ZIP. */
async function buildEventsResponse(request:NextRequest):Promise<{body:any;cacheable:boolean;cacheControl:string|null}>{
 const p=request.nextUrl.searchParams,postalCode=p.get("postalCode")||"33326",radius=Math.min(100,Math.max(1,Number(p.get("radius"))||25)),range=p.get("range")||"today";
 const clientToday=p.get("today"),today=clientToday&&/^\d{4}-\d{2}-\d{2}$/.test(clientToday)?clientToday:todayIn(DEFAULT_TZ);
 // Number(null) is 0, so only parse coordinates that were actually sent.
 const num=(k:string)=>{const v=p.get(k);return v==null||v.trim()===""?NaN:Number(v)};
 let lat=num("lat"),lng=num("lng");
 let usedZip=false;
 if(!Number.isFinite(lat)||!Number.isFinite(lng)||(lat===0&&lng===0)){
  const z=await zipCoords(postalCode);usedZip=z.ok;
  // Not a real US ZIP (e.g. 00000, 99999): say so instead of showing some other area's events.
  if(!z.ok&&z.reason==="bad")return{body:{invalidZip:true,events:[],coverage:{covered:true}},cacheable:true,cacheControl:null};
  // The lookup service didn't answer: say that too — never silently fall back to
  // Sunrise FL coordinates and show another area's events with no warning.
  if(!z.ok)return{body:{zipLookupFailed:true,events:[],coverage:{covered:true}},cacheable:false,cacheControl:null};
  [lat,lng]=z.coords;
 }
 const w=windowDates(range,today);
 await ensureSchemaSoft();
 // Bounding box first (uses the lat/lng index), exact distance second; rows without coordinates
 // (saved before coordinates existed) fall back to their city center below.
 // 10 extra miles: copies of an event just outside the search distance still help pick its picture (not shown).
 // "Big events" view (big=1): only festivals, fairs and yearly favorites, over the next week or month.
 const bigOnly=p.get("big")==="1",popular=p.get("popular")==="1",hot=p.get("hot")==="1",reach=radius+10;   // the database pre-picks likely ones by title (BIG_SQL); facets decide
 const dLat=reach/69,dLng=reach/(69*Math.cos(lat*Math.PI/180));
 // Keyword search (q): the database narrows the rows — the page's search box still
 // refines the returned cards client-side (same words, same all-must-match rule).
 const qRaw=(p.get("q")||"").trim();
 const params:any[]=[w.startDate,w.endDate,lat-dLat,lat+dLat,lng-dLng,lng+dLng];
 const kw=buildKeywordFilter(qRaw,params.length+(bigOnly?2:1));
 if(bigOnly)params.push(BIG_SQL);
 // Fetch cap: the answer keeps at most 2000 cards, and the rows past the search
 // distance only help pick pictures, so 2500 rows is enough headroom — fetching 4000
 // made every request do the dedup/picture work on rows it then threw away.
 const {rows}=await db.query(`select e.id,e.title,e.description,e.start_at,e.end_at,e.local_date::text as local_date,e.timezone,e.city,e.category,e.genre,e.tags,e.is_free,e.free_assumed,e.price_text,e.image_url,
   e.official_url,e.age_min,e.age_max,e.registration_text,e.recurrence,e.latitude,e.longitude,e.likes,e.series_id,s.name as source,v.name as venue,v.address as venue_address
  from events e join sources s on s.id=e.source_id left join venues v on v.id=e.venue_id
  where e.status='active' and e.local_date between $1::date and $2::date
   and ((e.latitude between $3 and $4 and e.longitude between $5 and $6) or e.latitude is null)
   ${bigOnly?"and (e.title ~* $7 or e.tags && array['Fair/Festival','Festival','Festivals']::text[])":""}
   ${kw.clause}
   ${popular?"and exists(select 1 from saved_events se where se.event_id=e.id)":""}
  order by e.start_at limit 2500`,[...params,...kw.params]);
 const now=Date.now();
 // Rows without coordinates fall back to their town's center below (cityCoords, one
 // lookup per town). Warm every distinct town in this page first, so those lookups
 // run together instead of one after another inside the row loop.
 const towns=[...new Set(rows.filter((r:any)=>r.latitude==null).map((r:any)=>String(r.city||"").trim()).filter(Boolean))];
 await Promise.all(towns.map(t=>cityCoords(t)));
 let events:any[]=[];const cancelledList:any[]=[],outside:any[]=[];
 for(const r of rows){
  const tz=r.timezone||DEFAULT_TZ,start=new Date(r.start_at),lp=localParts(start,tz);
  let la=r.latitude==null?NaN:Number(r.latitude),lo=r.longitude==null?NaN:Number(r.longitude),acc="venue";
  if(!Number.isFinite(la)){const k=String(r.city||"").trim();let c=CITY_COORDS[k];if(!c){const p=await cityCoords(k);if(p)c=[p.latitude,p.longitude]}if(!c)continue;[la,lo]=c;acc="city"}
  const d=miles(lat,lng,la,lo);
  if(d>radius){if(d<=radius+10)outside.push({id:r.id,title:decodeHtml(r.title||""),date:r.local_date||lp.date,city:r.city||"",source:r.source,image:r.image_url||"",venue:decodeHtml(r.venue||""),address:r.venue_address||"",time:lp.time==="00:00:00"?"":lp.time,lat:la,lng:lo});continue}
  const allDay=lp.time==="00:00:00";
  const e:any={id:"db-"+r.id,title:decodeHtml(r.title||""),city:r.city||"",venue:decodeHtml(r.venue||""),address:r.venue_address||"",date:r.local_date||lp.date,time:allDay?"":lp.time,
   image:r.image_url||"",url:r.official_url||"",category:r.category||"Local",genre:r.genre||"",desc:decodeHtml(r.description||""),tags:Array.isArray(r.tags)?r.tags:[],
   source:/^Ticketmaster/.test(r.source)?"Ticketmaster":r.source,priceText:r.price_text||undefined,isFree:Boolean(r.is_free),freeAssumed:Boolean(r.free_assumed)||undefined,ageMin:r.age_min??undefined,ageMax:r.age_max??undefined,registration:r.registration_text||undefined,recurrence:r.recurrence||undefined,
   distanceMiles:Math.round(d*10)/10,distanceAccuracy:acc,lat:la,lng:lo,_likes:r.likes||0,_series:r.series_id?[Number(r.series_id)]:[]};
  // A venue that charges admission (lib/venueAdmission.ts): show Paid + the admission price
  // even when the source never mentioned cost, for rows ingested before the rule existed.
  // (normalize() persists the same price on re-ingest; this is the display fallback.)
  // A "Free" marking with nothing behind it ("free parking", an AI guess) does not block
  // it — venueAdmissionPrice already requires no explicit "free admission" wording.
  if(!e.priceText){const ap=venueAdmissionPrice(e);if(ap){e.priceText=ap;e.isFree=false;e.freeAssumed=undefined}}
  // A ticketed venue with no verified amount (Broward Center): Paid, no number.
  applyTicketedVenue(e);
  if(e.source==="Ticketmaster"&&TM_JUNK.test(e.title))continue;
  if(/^\W*(cancel+ed|postponed)\b/i.test(e.title)){cancelledList.push(e);continue}   // "CANCELED: Kids in Motion" etc.
  if(discoveryRejection({...e,isDiscoveryEligible:e.source==="Ticketmaster"?true:undefined}))continue;
  // Instagram photo links are signed and stop working after a few days (the "oe" value is the expiry).
  {const oe=/cdninstagram\.com|fbcdn\.net/.test(e.image)&&e.image.match(/[?&]oe=([0-9A-Fa-f]{8})/);if(oe&&parseInt(oe[1],16)*1000<now+3600e3)e.image=""}
  if(/ticketm\.net\/dam\/c\//.test(e.image))e.image="";   // Ticketmaster stock picture
  // Every copy's picture travels with the card; the one shown is chosen at the end by the shared rule (lib/pictures).
  e._pics=e.image?[{id:r.id,image:e.image,source:e.source,title:e.title}]:[];
  e._places=[{id:r.id,venue:e.venue,address:e.address,city:e.city,source:e.source}];
  {const st=settingFor(e);e.tags=[...e.tags.filter((t:string)=>t!=="Indoor"&&t!=="Outdoor"),...(st?[st]:[])];
   // A cost the organizer states in its own event page's cost field is the strongest evidence: "$65" or "Free".
   const pt=String(e.priceText||"");e.statedCost=/\$\s?[1-9]/.test(pt)||feeInText(e)?"paid":/\bfree\b|no (cost|charge)/i.test(pt)?"free":null;   // a feed's "Free" loses to a fee named in the write-up
   // A title that says FREE outweighs a ticketing site's fee field (Ticketmaster lists small fees on free shows).
   if(e.statedCost==="paid"&&/(^|[\s:–-])free\b/i.test(e.title)&&!/\$\s?[1-9]/.test(`${e.title} ${e.desc||""}`))e.statedCost=null;
   // …unless the description names a ticket price ("Tickets are on sale for $13 each"): some feeds fill in "Free" by default.
   if(e.statedCost==="free"&&/\$\s?[1-9]\d*[^.]{0,30}\b(per (person|child|adult|ticket|family)|each|admission|tickets?|pp)\b|tickets? (are|cost|on sale)[^.]{0,30}\$\s?[1-9]/i.test(`${e.title} ${e.desc||""}`))e.statedCost="paid";
   e.paid=e.statedCost==="free"?false:isPaid(e);if(e.paid)e.isFree=false;if(e.statedCost==="free")e.isFree=true;const dine=diningNotFree(e);if(dine){e.isFree=false;if(e.statedCost==="free")e.statedCost=undefined}
   const facets=facetsFor(e).filter(f=>!(f==="Free"&&e.statedCost==="paid")),ages=cleanAges(e);if(e.statedCost==="free"&&!facets.includes("Free"))facets.push("Free");e.facets=facets;e.labels=displayTags(e,facets).slice(0,5);e.ageMin=ages.ageMin;e.ageMax=ages.ageMax}
  // "Today": hide timed events that have already ended (or started over 2 hours ago with no end time).
  // "Today": hide events that are over. Many listings give only a start time (open houses, festivals),
  // so without an end time we assume 4 hours. Events in progress are marked "Happening now".
  let live=false,over=false;   // over: finished earlier today (kept until duplicates are matched, then removed)
  // "All day" listings (exhibits, scavenger hunts, class series) are really open-hours things: libraries, studios and
  // offices close by evening, so after 8 PM local time they're done for today.
  if((range==="today"||e.date===today&&(range.startsWith("next")||range==="thisweekend"))&&allDay&&Number(localParts(new Date(now),tz).time.slice(0,2))>=20)over=true;
  if((range==="today"||e.date===today&&(range.startsWith("next")||range==="thisweekend"))&&!allDay){// No end time, or an "end" that's really the end of the day (a 9:30 AM walk "ending" at midnight): assume 4 hours.
   const endAt=r.end_at?new Date(r.end_at).getTime():0,span=endAt-start.getTime();
   const end=span>0&&span<=12*3600e3?endAt:start.getTime()+4*3600e3;if(end<now)over=true;else live=start.getTime()<=now}
  if(live)e.live=true;if(over)e.over=true;
  if(bigOnly&&!(e.facets||[]).includes("Big events"))continue;
  events.push(e);
 }
 // Same program on the same day at several places of one organizer (library branches) -> one card, nearest first.
 const groups=new Map<string,any[]>();
 const isIg=(e:any)=>/ · Instagram$/.test(e.source||"");
 // Round-up accounts repost other people's events: their copy gives way to the organizer's own listing.
 const isRoundup=(e:any)=>/^(Miami Residents|Weekend Broward|The Broward Scene|To Do with Kids (Broward|Miami)) · Instagram$/.test(e.source||"");
 // Only within one organizer: two different hosts' "Trunk or Treat" on the same day are two events, not one card.
 for(const e of events){const k=`${String(e.source||"").replace(/ · Instagram$/,"")}|${collapseKey(e.title,e.date)}`;const g=groups.get(k);g?g.push(e):groups.set(k,[e])}
 events=[...groups.values()].map(g=>{g.sort((a:any,b:any)=>(a.over?1:0)-(b.over?1:0)||a.distanceMiles-b.distanceMiles||((a.source==="Ticketmaster"?1:0)-(b.source==="Ticketmaster"?1:0))||(isIg(a)?1:0)-(isIg(b)?1:0)||(isRoundup(a)?1:0)-(isRoundup(b)?1:0));const venues=new Set(g.map((x:any)=>x.venue));let m={...g[0]};for(const o of g.slice(1))m=mergeCopy(m,o);return{...m,moreLocations:venues.size-1,otherVenues:[...venues].slice(1,6)}})
  .sort((a:any,b:any)=>(a.date+(a.time||"")).localeCompare(b.date+(b.time||""))||((a.source==="Ticketmaster"?1:0)-(b.source==="Ticketmaster"?1:0)));
 // ---- One card per real-world event, whatever the source ----
 // The same event reaches us from a city calendar, the city's Instagram, round-up accounts and Ticketmaster, under
 // slightly different titles ("Boo Bash" / "Boo Bash at ArtsPark", "Shred Event" / "Document Shred Event"), and
 // sometimes twice from one source (a cut-off title). Two listings are the same event when they're on the same day
 // and either (a) start at the same time at the same venue with overlapping titles, or (b) are in the same place and
 // their titles mostly match (one of them a post), or (c) come from one source at one time with one title cut off.
 // Which copy leads the card: the organizer's calendar, then Ticketmaster, then the organizer's post, then round-ups.
 const rank=(e:any)=>isRoundup(e)?3:isIg(e)?2:e.source==="Ticketmaster"?1:0;
 // The same photo on 3+ differently named events is a cover or a placeholder (a round-up post's cover, a city's
 // generic banner), not any one event's picture. Library category pictures (a storytime photo on storytimes) are fine.
 const igPics=[...new Set((events as any[]).flatMap(e=>(e._pics||[]).map((p:any)=>p.image as string)).filter(u=>!/static\.libnet\.info|ticketm\.net/.test(u)))];
 if(igPics.length){
  const shared=new Set((await db.query("select image_url from events where image_url=any($1) group by image_url having count(distinct lower(title))>=3",[igPics]).catch(()=>({rows:[]}))).rows.map((r:any)=>r.image_url));
  for(const e of events as any[]){if(shared.has(e.image))e.image="";e._pics=(e._pics||[]).filter((p:any)=>!shared.has(p.image))}
 }
 // Matching rules (lib/sameCard, with tests): same day; same time and venue; a post about a listed event; or same
 // town and time from two listers sharing two title words, never across two different named places.
 const wc=new Map<any,Set<string>>(),W=(e:any)=>{let w=wc.get(e);if(!w){w=words(e.title);wc.set(e,w)}return w};
 const same=(a:any,b:any)=>sameEventCard(a,b,W);
 const better=(a:any,b:any)=>rank(a)!==rank(b)?rank(a)<rank(b):(!!a.image!==!!b.image?!!a.image:(a.desc||"").length>=(b.desc||"").length);
 // A listing joins a card when it matches ANY copy already on it (the city's "Day of the Dead Celebration" and a post's
 // "Day of The Dead Festival" each match the post "Day of the Dead", not each other).
 const kept:any[]=[],members:any[][]=[],byDay=new Map<string,number[]>();
 for(const e of [...events].sort((a:any,b:any)=>rank(a)-rank(b))){
  const idx=byDay.get(e.date)||[];const i=idx.find(k=>same(kept[k],e)||members[k].some(x=>same(x,e)));
  if(i===undefined){idx.push(kept.length);byDay.set(e.date,idx);kept.push(e);members.push([e]);continue}
  members[i].push(e);
  const c=kept[i],m=better(c,e)?mergeCopy(c,e):mergeCopy(e,c);   // the leading copy takes the other's photo/details if it lacks them
  wc.set(m,words(m.title));kept[i]=m;
 }
 // Same production, different performances (a 1 PM matinee and a 6:30 PM evening show of one
 // musical): the performances stay separate cards, but the production's cost and ticket link
 // are shared, so no card calls a paid show Free while another calls it Paid — and no card's
 // "Official event page" is a login-walled social link when a ticket page exists.
 shareProductionEvidence(kept);
 // The picture: one rule for every card and event page (lib/pictures), whichever copy leads.
 // Copies just outside the search distance join the picture choice (same matching as lib/copies, which the event page uses).
 if(outside.length){
  const now2=Date.now(),okPic=(u:string)=>{const oe=/cdninstagram\.com|fbcdn\.net/.test(u)&&u.match(/[?&]oe=([0-9A-Fa-f]{8})/);return!(oe&&parseInt(oe[1],16)*1000<now2)&&!/ticketm\.net\/dam\/c\//.test(u)};
  const extra=outside.map(o=>okPic(o.image)?o:{...o,image:""});
  const shared=extra.length?new Set((await db.query("select image_url from events where image_url=any($1) group by image_url having count(distinct lower(title))>=3",[[...new Set(extra.map(o=>o.image).filter(Boolean))]]).catch(()=>({rows:[]}))).rows.map((r:any)=>r.image_url)):new Set();
  for(const e of kept){
   const ig=/ · Instagram$/.test(e.source||"");
   for(const o of extra)if(o.date===e.date&&!(o.image&&shared.has(o.image))&&sameEvent(e.title,o.title)&&(town(o.city)===town(e.city)||(e.lat!=null&&Math.hypot((o.lat-e.lat)*69,(o.lng-e.lng)*69*Math.cos(e.lat*Math.PI/180))<4))&&(ig||/ · Instagram$/.test(o.source)||(!!e.time&&o.time===e.time)))
    {if(o.image)(e._pics||=[]).push({id:o.id,image:o.image,source:o.source,title:o.title});(e._places||=[]).push({id:o.id,venue:o.venue,address:o.address,city:o.city,source:o.source})}
  }
 }
 for(const e of kept){e.image=bestPicture(e.title,e._pics||[]);delete e._pics;delete e.lat;delete e.lng
  // The place: same shared choice as the event page (lib/places) — but the card shows its
  // own row's venue: one card per program per day at several places (library branches)
  // would otherwise show the earliest-ingested session's venue with this session's time.
  e._ids=[...new Set([Number(String(e.id).replace(/^db-/,"")),...(e._places||[]).map((x:any)=>Number(x.id))])].filter(Number.isFinite);e._sources=new Set((e._places||[]).map((x:any)=>x.source)).size||1;
  const ownId=Number(String(e.id).replace(/^db-/,""));const pl=choosePlace(e._places||[],Number.isFinite(ownId)?ownId:undefined);if(pl){e.venue=pl.venue||"";e.address=pl.address||""}delete e._places
  // Indoor/Outdoor from the place the card finally shows (the same call the quality check makes).
  {const st=settingFor(e);e.tags=[...(e.tags||[]).filter((t:string)=>t!=="Indoor"&&t!=="Outdoor"),...(st?[st]:[])]}}
 // No picture from any copy: the same event's picture from another date (recurring events), same rule as event pages.
 {const need=kept.filter((e:any)=>!e.image&&e.id?.startsWith("db-"));
  if(need.length){const fam=await familyPictures(need.map((e:any)=>({title:e.title,city:e.city})));for(const e of need)e.image=fam.get(familyKey(e.title,e.city))||""}}
 // Still nothing: a library photo of that kind of event (lib/stockPhotos), the same one its event page shows.
 // The pick is a pure function of the event (title + venue): it never consults what else is on this page.
 // A page-dependent pick was the card/detail mismatch — the card showing one library photo while the event's
 // own page showed another. Same-title events at different venues seed differently by construction, so a day's
 // list does not show one photo on two different events; the same title at the same venue is one recurring
 // event and keeps one photo on every date.
 for(const e of kept as any[]){
  if(!e.image){const p=await stockPicture(e,undefined,{eventId:e.id});if(p){e.image=p;e.stockImage=true}}
  // A picture on someone else's site can be blocked or taken down; the card switches to the library photo then.
  // The backup avoids only this event's own picture, so it never equals the primary.
  else if(/^https?:/.test(e.image)){const p=await stockPicture(e,new Set([e.image]),{eventId:e.id,forBackup:true});if(p){e.backupImage=p}}
 }
 // A stored copy can be gone (a purge deleted bytes a borrowed picture still points at): the card
 // would fall back to the emoji tile, so verify the copies this list uses and swap any missing
 // one for a library photo before answering.
 const ownKeys=[...new Set((kept as any[]).map((e:any)=>{const m=/^\/img\/([0-9a-f]{24})$/.exec(e.image||"");return m?m[1]:null}).filter(Boolean))] as string[];
 if(ownKeys.length){
  const have=await existingImageKeys(ownKeys);
  for(const e of kept as any[]){
   const m=/^\/img\/([0-9a-f]{24})$/.exec(e.image||"");
   if(m&&!have.has(m[1])){const p=await stockPicture(e,new Set([e.image]),{eventId:e.id});if(p){e.image=p;e.stockImage=true}else e.image="";}
  }
 }
 // Any picture that fails to load in the browser falls back to the library photo, not the emoji
 // tile — the same always-backup rule the event page already uses (lib/copies).
 for(const e of kept as any[]){
  if(e.image&&!e.backupImage){const p=await stockPicture(e,new Set([e.image]),{eventId:e.id,forBackup:true});if(p){e.backupImage=p}}
 }
 // No per-page re-pick of a shared photo: re-picking the second card from the library was the other
 // half of the card/detail mismatch (the card showed a library photo its own page never showed).
 // Duplicates are prevented by construction now — same-title events at different venues seed their
 // library photo differently — and the audit's duplicate-image finding still flags any that remain,
 // instead of papering over them with a photo the detail page doesn't show. A photo several
 // differently named events share is already dropped above (the `shared` query); two cards sharing
 // one real banner photo keep it, and agree with their pages.
 events=kept.sort((a:any,b:any)=>(a.date+(a.time||"")).localeCompare(b.date+(b.time||""))||((a.source==="Ticketmaster"?1:0)-(b.source==="Ticketmaster"?1:0)));
 // A listing marked cancelled ("CANCELLED: Downtown Hollywood ArtWalk") also hides other sources' copies of that event
 // and its parts ("POP-UP at ArtWalk"): same day, same town, and the title carries its distinctive name.
 if(cancelledList.length){
  const GENERIC=new Set(["downtown","annual","event","night","the","and","city","town","village","fall","spring","summer","winter","community","family","festival","party","market","show","program","class"]);
  const cores=cancelledList.map(c=>{const tw=new Set(town(c.city).split(/[^a-z]+/));return{date:c.date,town:town(c.city),core:c.title.toLowerCase().replace(/^\W*(cancel+ed|postponed)\W*/,"").split(/[^a-z0-9]+/).filter((w:string)=>w.length>=5&&!tw.has(w)&&!GENERIC.has(w)).sort((a:string,b:string)=>b.length-a.length)[0]}}).filter(c=>c.core);
  events=events.filter((e:any)=>!cores.some(c=>c.date===e.date&&c.town===town(e.city)&&new RegExp(`\\b${c.core}\\b`,"i").test(e.title)));
 }
 // Finished earlier today: removed now, together with any copies merged into them (a round-up's "all day" repost of
 // a 10 AM event shouldn't linger after the real one is over).
 events=events.filter((e:any)=>!e.over);
 const localCount=events.filter((e:any)=>e.source!=="Ticketmaster").length;
 // No results: tell the page whether that's "nothing this day" or "we're not in this area yet".
 const coverage=events.length?{covered:true}:{covered:await covered(lat,lng,today),place:usedZip?zipPlaceName(postalCode)||null:null};
 // (Answers are cached for a minute by GET above — there is no Vercel edge cache in
 // front of the box anymore; the s-maxage below now only speaks to any future CDN.)
 // Favorites (popular=1): how many people saved each card (any of its copies); the most-loved come first on the page.
 if(popular&&events.length){
  const ids=[...new Set(events.flatMap((e:any)=>e._ids||[]))];
  const n=new Map((await db.query("select event_id,count(*)::int as n from saved_events where event_id=any($1) group by event_id",[ids]).catch(()=>({rows:[]}))).rows.map((r:any)=>[Number(r.event_id),r.n]));
  for(const e of events as any[])e.saves=(e._ids||[]).reduce((a:number,id:number)=>a+(n.get(id)||0),0);
  events=events.filter((e:any)=>e.saves>0);
 }
 // Popular (hot=1): what people near you are into today / this weekend. Signals: listed by several sources, Instagram
 // likes and comments, saves, calendar adds and shares on GoToday, "Remind me next year" follows, a yearly favorite
 // seen last year, and big-event types (festivals, fairs, parades). Only events with real signals make the list.
 if(hot&&events.length){
  const ids=[...new Set(events.flatMap((e:any)=>e._ids||[]))],series=[...new Set(events.flatMap((e:any)=>e._series||[]))];
  const [sv,ac,fo,ly]=await Promise.all([
   db.query("select event_id,count(*)::int n from saved_events where event_id=any($1) group by event_id",[ids]).catch(()=>({rows:[]})),
   db.query("select event_id,sum(case when action='calendar' then 3 when action='share' then 2 else 1 end)::int n from event_actions where event_id=any($1) and at>now()-interval '60 days' group by event_id",[ids]).catch(()=>({rows:[]})),
   db.query("select series_id,count(*)::int n from follows where series_id=any($1) group by series_id",[series]).catch(()=>({rows:[]})),
   db.query("select distinct series_id from events where series_id=any($1) and local_date<current_date-300",[series]).catch(()=>({rows:[]}))]);
  const m=(q:any,k:string)=>new Map<number,number>(q.rows.map((r:any)=>[Number(r[k]),Number(r.n??1)]));
  const S=m(sv,"event_id"),A=m(ac,"event_id"),F=m(fo,"series_id"),L=new Set(ly.rows.map((r:any)=>Number(r.series_id)));
  for(const e of events as any[]){const ids=e._ids||[],ser=e._series||[];
   const saves=ids.reduce((a:number,id:number)=>a+(S.get(id)||0),0),acts=ids.reduce((a:number,id:number)=>a+(A.get(id)||0),0),follows=ser.reduce((a:number,id:number)=>a+(F.get(id)||0),0);
   e.popularity=Math.round(10*(3*((e.facets||[]).includes("Big events")?1:0)+2*Math.max(0,(e._sources||1)-1)+1.5*Math.log2(1+(e._likes||0))+4*saves+acts+3*follows+2*(ser.some((id:number)=>L.has(id))?1:0)))/10}
  events=events.filter((e:any)=>e.popularity>=3).sort((a:any,b:any)=>b.popularity-a.popularity).slice(0,60);
 }
 // Trust row (cards + detail): saves, follows, loves and the public "worth it"
 // verdict for every card, from the rows already
 // stored. Love counts are grouped by (event, family, year) so one tap is never counted twice.
 // Counts ride the route's one-minute cache, like the rest of the listing data.
 if(events.length){
  const ids=[...new Set(events.flatMap((e:any)=>e._ids||[]))],series=[...new Set(events.flatMap((e:any)=>e._series||[]))];
  const [sv,fo,lv,vv,pe]=await Promise.all([
   db.query("select event_id,count(*)::int n from saved_events where event_id=any($1) group by event_id",[ids]).catch(()=>({rows:[]})),
   db.query("select series_id,count(*)::int n from follows where series_id=any($1) group by series_id",[series]).catch(()=>({rows:[]})),
   db.query("select event_id,series_id,loved_year,count(*)::int n from event_love where event_id=any($1) or series_id=any($2) group by event_id,series_id,loved_year",[ids,series]).catch(()=>({rows:[]})),
   db.query("select event_id,sum(case when vote=1 then 1 else 0 end)::int as up,sum(case when vote=-1 then 1 else 0 end)::int as down from event_votes where event_id=any($1) group by event_id",[ids]).catch(()=>({rows:[]})),
   db.query("select series_id,event_id,event_date::text as event_date,sum(case when vote=1 then 1 else 0 end)::int as up,sum(case when vote=-1 then 1 else 0 end)::int as down from event_votes where series_id=any($1) group by series_id,event_id,event_date",[series]).catch(()=>({rows:[]})),
  ]);
  const sm=new Map(sv.rows.map((r:any)=>[Number(r.event_id),Number(r.n)]));
  const fm=new Map(fo.rows.map((r:any)=>[Number(r.series_id),Number(r.n)]));
  const lrows=lv.rows.map((r:any)=>({event_id:r.event_id==null?null:Number(r.event_id),series_id:r.series_id==null?null:Number(r.series_id),loved_year:Number(r.loved_year),n:Number(r.n)}));
  // Card verdicts (lib/votes.ts): the same two grouped reads serve every card —
  // this occurrence's votes, and its series' past editions for "Last time". A
  // card only ever receives a verdict that is already public (3+ votes): below
  // the line cardVerdict returns null and the counts stay on the server. The
  // tag words are read in one more grouped query, only for the listings whose
  // own verdict is public.
  const vm=new Map(vv.rows.map((r:any)=>[Number(r.event_id),{up:Number(r.up),down:Number(r.down)}]));
  const perows=pe.rows.map((r:any)=>({series_id:r.series_id==null?null:Number(r.series_id),event_id:Number(r.event_id),event_date:String(r.event_date),up:Number(r.up),down:Number(r.down)}));
  const ownOf=(e:any)=>{let up=0,down=0;for(const id of e._ids||[]){const v=vm.get(id);if(v){up+=v.up;down+=v.down}}return{up,down}};
  const publicIds=[...new Set(events.filter((e:any)=>publicVerdict(ownOf(e).up,ownOf(e).down)).flatMap((e:any)=>e._ids||[]))];
  const tg=publicIds.length?(await db.query("select event_id,unnest(tags) as tag,count(*)::int as n from event_votes where event_id=any($1) group by event_id,tag",[publicIds]).catch(()=>({rows:[]}))).rows:[];
  const tm=new Map<number,Map<string,number>>();
  for(const r of tg as any[]){const id=Number(r.event_id);let m=tm.get(id);if(!m){m=new Map();tm.set(id,m)}m.set(String(r.tag),(m.get(String(r.tag))||0)+Number(r.n))}
  for(const e of events as any[]){
   const eids=e._ids||[],ser=e._series||[];
   e.saves=eids.reduce((a:number,id:number)=>a+(sm.get(id)||0),0);
   e.follows=ser.reduce((a:number,id:number)=>a+(fm.get(id)||0),0);
   const s=loveStatsFor(lrows,{ids:eids,seriesIds:ser,year:Number(String(e.date||"").slice(0,4))||new Date().getFullYear()});
   e.loves=s.loves;e.lovedBefore=s.lovedBefore;e.worthGoing=s.worthGoing;
   const o=ownOf(e),merged=new Map<string,number>();
   for(const id of eids){const m=tm.get(id);if(m)for(const [tag,n] of m)merged.set(tag,(merged.get(tag)||0)+n)}
   const cv=cardVerdict({ownUp:o.up,ownDown:o.down,tagCounts:[...merged].map(([tag,n])=>({tag,n})),pastEditions:perows.filter(r=>r.series_id!=null&&ser.includes(r.series_id as number)),ownIds:new Set(eids),beforeDate:String(e.date||"")});
   if(cv)e.voteVerdict=cv;
  }
 }
 for(const e of events as any[]){delete e._ids;delete e._sources;delete e._likes;delete e._series}
 const body={coverage,events:events.slice(0,2000).map((e:any)=>{const d=cleanStaleDates(e.desc,e.date);return{...e,desc:d.length>320?d.slice(0,317)+"…":d}}),range,startDate:w.startDate,endDate:w.endDate,center:[lat,lng],radius,q:qRaw||undefined,localCount,ticketmasterCount:events.length-localCount,total:events.length};
 return{body,cacheable:true,cacheControl:"public, s-maxage=600, stale-while-revalidate=1800"};
}
