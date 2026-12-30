// What a signed-in person has saved and follows, shaped for the My GoToday page and their calendar feed.
import {db} from "./db";
import {decodeHtml,isAllDay} from "./event-detail";
import type {CalEvent} from "./calendar";
import {DEFAULT_TZ,localParts} from "./time";
import {rowToEvent,startOf,endOf} from "./community";
import {rrule} from "./repeat";
import {shiftToDate} from "./event-days";
import {facetsFor,cleanAges,settingFor,isPaid,diningNotFree,feeInText,type Facet} from "./facets";
import {venueAdmissionPrice,applyTicketedVenue} from "./venueAdmission";

const SITE=process.env.NEXT_PUBLIC_SITE_URL||"https://www.mygotoday.com";
export type MyEventRow={id:number;title:string;start:Date;end:Date|null;tz:string;venue:string|null;city:string;image:string|null;description:string;cancelled:boolean;source:string;date:string;
 time:string;isFree:boolean;priceText?:string;category:string;genre:string;tags:string[];ageMin?:number;ageMax?:number;registration?:string;facets:Facet[]};
const isCancelled=(t:string)=>/^\W*(cancel+ed|postponed)\b/i.test(t);
const COLS=`e.id,e.title,e.start_at,e.end_at,e.timezone,e.city,e.image_url,e.description,e.local_date::text as date,v.name as venue,s.name as source,e.is_free,e.price_text,e.category,e.genre,e.tags,e.age_min,e.age_max,e.registration_text`;

/** Card data for a saved event row: the same cost/facet rule the search API applies
 *  (app/api/events/route.ts), so the card on My GoToday matches the card in search.
 *  Kept as a mirror, not shared, so the feed code stays untouched. */
export function savedRowToCard(r:any){
 const tz=r.timezone||DEFAULT_TZ,lp=localParts(new Date(r.start_at),tz);
 const title=decodeHtml(r.title||"").replace(/^\W*(cancel+ed|postponed)\W*/i,"");
 const e:any={title,desc:decodeHtml(r.description||""),tags:Array.isArray(r.tags)?r.tags:[],category:r.category||"Local",genre:r.genre||"",source:r.source,priceText:r.price_text||undefined,isFree:Boolean(r.is_free),ageMin:r.age_min??undefined,ageMax:r.age_max??undefined,venue:r.venue?decodeHtml(r.venue):null};
 // A venue that charges admission: show Paid + the admission price even when the
 // source never mentioned cost, for rows ingested before the rule existed.
 if(!e.priceText){const ap=venueAdmissionPrice(e);if(ap){e.priceText=ap;e.isFree=false}}
 // A ticketed venue with no verified amount (Broward Center): Paid, no number.
 applyTicketedVenue(e);
 const st=settingFor(e);e.tags=[...e.tags.filter((t:string)=>t!=="Indoor"&&t!=="Outdoor"),...(st?[st]:[])];
 // A cost the organizer states in its own event page's cost field is the strongest evidence.
 const pt=String(e.priceText||"");e.statedCost=/\$\s?[1-9]/.test(pt)||feeInText(e)?"paid":/\bfree\b|no (cost|charge)/i.test(pt)?"free":null;
 if(e.statedCost==="paid"&&/(^|[\s:–-])free\b/i.test(e.title)&&!/\$\s?[1-9]/.test(`${e.title} ${e.desc||""}`))e.statedCost=null;
 if(e.statedCost==="free"&&/\$\s?[1-9]\d*[^.]{0,30}\b(per (person|child|adult|ticket|family)|each|admission|tickets?|pp)\b|tickets? (are|cost|on sale)[^.]{0,30}\$\s?[1-9]/i.test(`${e.title} ${e.desc||""}`))e.statedCost="paid";
 e.paid=e.statedCost==="free"?false:isPaid(e);if(e.paid)e.isFree=false;if(e.statedCost==="free")e.isFree=true;const dine=diningNotFree(e);if(dine){e.isFree=false;if(e.statedCost==="free")e.statedCost=undefined}
 const facets=facetsFor(e).filter(f=>!(f==="Free"&&e.statedCost==="paid")),ages=cleanAges(e);if(e.statedCost==="free"&&!facets.includes("Free"))facets.push("Free");
 return{id:"db-"+r.id,title,city:r.city||"",venue:e.venue||undefined,date:r.local_date||lp.date,time:lp.time==="00:00:00"?"":lp.time,category:e.category,genre:e.genre,desc:e.desc,tags:e.tags,source:e.source,isFree:e.isFree,priceText:e.priceText,facets,ageMin:ages.ageMin,ageMax:ages.ageMax,registration:r.registration_text||undefined};
}

const row=(r:any):MyEventRow=>{const c=savedRowToCard(r);return{id:r.id,title:c.title,start:new Date(r.start_at),end:r.end_at?new Date(r.end_at):null,tz:r.timezone||DEFAULT_TZ,
 venue:r.venue?decodeHtml(r.venue):null,city:r.city||"",image:r.image_url,description:decodeHtml(r.description||""),cancelled:isCancelled(r.title||""),source:r.source,date:r.date,
 time:c.time,isFree:c.isFree,priceText:c.priceText,category:c.category,genre:c.genre,tags:c.tags,ageMin:c.ageMin,ageMax:c.ageMax,registration:c.registration,facets:c.facets}};

export async function savedEvents(userId:number,fromDaysAgo=30){
 const {rows}=await db.query(`select ${COLS} from saved_events se join events e on e.id=se.event_id join sources s on s.id=e.source_id left join venues v on v.id=e.venue_id
  where se.user_id=$1 and e.start_at>now()-make_interval(days=>$2) order by e.start_at`,[userId,fromDaysAgo]);
 return rows.map(row);
}

export type Followed={seriesId:number;title:string;town:string|null;next:MyEventRow|null;last:MyEventRow|null};
/** Card data for a followed series whose next date isn't announced yet: the same card
 *  shape, no cost badge — the date reads "Date TBA" and the description
 *  (composed by the caller, who has the translations) says when it last happened.
 *  The photo is the last occurrence's (passed in resolved, like saved rows), so the
 *  card shows last year's picture until the new date is announced — then the next
 *  occurrence's card takes over with the new photo on its own. When the last
 *  occurrence truly has no photo, the card carries a text note instead (never the
 *  pin tile). Links to the last occurrence when there is one; null when there
 *  isn't (then the card is not a link at all). A backup library photo rides along
 *  so a stored picture that fails to load falls back to a real photo, not the tile. */
export function followedPlaceholder(f:Followed,desc:string,photoNote:string,image?:string,backupImage?:string,stock?:boolean){
 const last=f.last;
 return{card:{id:`series-${f.seriesId}`,title:f.title,city:last?.city||f.town||"",venue:last?.venue||undefined,date:"",time:"",
  image:image||undefined,stockImage:stock||undefined,backupImage:backupImage||undefined,category:last?.category||"Local",genre:last?.genre||"",desc,tags:last?.tags||[],source:last?.source||"",
  isFree:last?.isFree??true,priceText:last?.priceText,facets:last?.facets||[]},
  href:last?`/events/db-${last.id}`:null,hideCost:true,photoNote:image?undefined:photoNote};
}
/** Followed families: their next listed date (if announced) and when it last happened.
 *  The last occurrence comes back as a full row, so its photo can stand in until the
 *  next date is announced. */
export async function followedSeries(userId:number):Promise<Followed[]>{
 const {rows}=await db.query(`select es.id,es.title,es.town from follows f join event_series es on es.id=f.series_id where f.user_id=$1 order by f.created_at desc`,[userId]);
 if(!rows.length)return[];
 const ids=rows.map((r:any)=>r.id);
 const next=(await db.query(`select distinct on (e.series_id) e.series_id,${COLS} from events e join sources s on s.id=e.source_id left join venues v on v.id=e.venue_id
   where e.series_id=any($1::int[]) and e.status='active' and e.local_date>=current_date and e.title !~* '^\\W*(cancel+ed|postponed)'
   order by e.series_id,e.start_at,(s.name like '% · Instagram')`,[ids])).rows;
 const last=(await db.query(`select distinct on (e.series_id) e.series_id,${COLS} from events e join sources s on s.id=e.source_id left join venues v on v.id=e.venue_id
   where e.series_id=any($1::int[]) and e.local_date<current_date order by e.series_id,e.local_date desc`,[ids])).rows;
 const N=new Map(next.map((r:any)=>[r.series_id,row(r)])),L=new Map(last.map((r:any)=>[r.series_id,row(r)]));
 return rows.map((r:any)=>({seriesId:r.id,title:r.title,town:r.town,next:N.get(r.id)||null,last:L.get(r.id)||null}));
}

/** The days this person has put each event on their calendar with the Calendar button,
 *  by event key ("db-123" -> ["2027-01-10", …]), for the calendar buttons' state. */
export async function calendarAddDates(userId:number):Promise<Record<string,string[]>>{
 const {rows}=await db.query("select event_id,on_date::text as d from calendar_adds where user_id=$1 order by on_date",[userId]).catch(()=>({rows:[]}));
 const out:Record<string,string[]>={};
 for(const r of rows as any[]){const k=`db-${r.event_id}`;(out[k]??=[]).push(String(r.d))}
 return out;
}

/** Everything for the personal calendar: the events this person created, every listed date of
 *  followed events (one per day), and the events they added with the Calendar button — each of
 *  those on the one day they picked. Saved events are NOT here: saving and adding to a calendar
 *  are two different actions (Dec 30, 2026), and only the Calendar button writes calendar_adds. */
export async function calendarEvents(userId:number){
 // Events added with the Calendar button, each on its picked day (recent past kept, so a day
 // that just went by — and a cancellation of it — still reaches subscribed calendars).
 const added=(await db.query(`select ${COLS},ca.on_date::text as on_date from calendar_adds ca join events e on e.id=ca.event_id
   join sources s on s.id=e.source_id left join venues v on v.id=e.venue_id
   where ca.user_id=$1 and ca.on_date>=current_date-60 order by ca.on_date`,[userId]).catch(()=>({rows:[]}))).rows.map((r:any)=>({...row(r),onDate:String(r.on_date)}));
 // Events this person created on GoToday (public or private, also while a public one waits for review).
 const mine=(await db.query(`select * from community_events where user_id=$1 and status in ('live','pending') and (start_date>=current_date-60 or coalesce(repeat->>'kind','none')<>'none')`,[userId]).catch(()=>({rows:[]}))).rows.map(rowToEvent);
 const fol=(await db.query(`select distinct on (e.series_id,e.local_date) ${COLS} from follows f join events e on e.series_id=f.series_id
   join sources s on s.id=e.source_id left join venues v on v.id=e.venue_id
   where f.user_id=$1 and e.start_at>now()-interval '60 days' and (e.status='active' or e.title ~* '^\\W*(cancel+ed|postponed)')
   order by e.series_id,e.local_date,(e.title ~* '^\\W*cancel') desc,(s.name like '% · Instagram'),e.start_at`,[userId])).rows.map(row);
 // A date that's cancelled anywhere is shown as cancelled; the same date from two sources is one entry.
 const seen=new Set<string>(),out:{e:CalEvent;cancelled?:boolean}[]=[];
 for(const c of mine){
  seen.add(`${c.title.toLowerCase()}|${c.date}`);
  out.push({e:{uid:`gotoday-c${c.id}`,title:c.title,description:c.description,location:[c.venue,c.address,c.city].filter(Boolean).join(", "),start:startOf(c),end:endOf(c),allDay:c.allDay,tz:c.tz,url:`${SITE}/e/${c.shareToken}`,rrule:rrule(c.date,c.repeat)||undefined}});
 }
 for(const r of fol){
  const k=`${r.title.toLowerCase()}|${r.date}`;if(seen.has(k))continue;seen.add(k);
  out.push({cancelled:r.cancelled,e:{uid:`gotoday-${r.id}`,title:r.title,description:r.description,location:[r.venue,r.city].filter(Boolean).join(", "),
   start:r.start,end:r.end,allDay:isAllDay(r.start,r.tz),tz:r.tz,url:`${SITE}/events/db-${r.id}`}});
 }
 for(const r of added){
  const s=shiftToDate(r,r.onDate);
  const k=`${r.title.toLowerCase()}|${r.onDate}`;if(seen.has(k))continue;seen.add(k);
  out.push({cancelled:r.cancelled,e:{uid:`gotoday-${r.id}-${r.onDate}`,title:r.title,description:r.description,location:[r.venue,r.city].filter(Boolean).join(", "),
   start:s?s.start:r.start,end:s?s.end:r.end,allDay:s?s.allDay:isAllDay(r.start,r.tz),tz:r.tz,url:`${SITE}/events/db-${r.id}`}});
 }
 return out;
}

/** The calendar apps GoToday syncs to — each one gets its own toggle on My GoToday,
 *  so someone can pause Apple Calendar while Google Calendar keeps syncing. */
export const CAL_APPS=["Google Calendar","Apple Calendar","Outlook"] as const;
export type CalApp=typeof CAL_APPS[number];

/** Which calendar app a feed request comes from, by its User-Agent. A person opening
 *  the link in their browser returns null; an app we can't name returns "your calendar app"
 *  (it still gets the full feed — an unidentified calendar is never blocked). */
export function clientFromUA(ua:string):string|null{
 const browser=/Chrome\/|Firefox\/|Safari\/\d|Edg\//.test(ua)&&!/Google-Calendar|FeedFetcher|Googlebot|dataaccessd|CalendarAgent/i.test(ua);
 if(browser)return null;
 if(/Google/i.test(ua))return "Google Calendar";
 if(/dataaccessd|CalendarAgent|iCal|Apple|iOS|Darwin|macOS/i.test(ua))return "Apple Calendar";
 if(/Microsoft|Outlook|Exchange|MSOffice/i.test(ua))return "Outlook";
 return "your calendar app";
}

/** Which calendar apps read this person's GoToday calendar (each one separately), which ones are paused,
 *  which ones were EVER added, and which "Add to…" they tapped last. A paused app reads as not connected: its row is kept (so the
 *  status comes back the moment it's turned on again) but it doesn't count here. "Added" has no 30-day
 *  window on purpose: an app added long ago that hasn't fetched lately must not flip itself off — the
 *  toggle for a calendar you never added is the only one that stays off. */
export async function calendarStatus(userId:number){
 const r=(await db.query("select cal_clicked_at,cal_clicked,coalesce(cal_enabled,true) as cal_enabled,coalesce(cal_disabled,'{}') as cal_disabled from users where id=$1",[userId])).rows[0]||{};
 const disabled:Array<string>=r.cal_disabled||[];
 const apps=(await db.query("select client,last_seen from calendar_clients where user_id=$1 and last_seen>now()-interval '30 days' order by first_seen",[userId]).catch(()=>({rows:[]}))).rows;
 const added=(await db.query("select distinct client from calendar_clients where user_id=$1",[userId]).catch(()=>({rows:[]}))).rows.map((a:any)=>a.client);
 return{enabled:r.cal_enabled!==false,disabled,added,clickedAt:r.cal_clicked_at?.toISOString?.()||r.cal_clicked_at||null,clicked:r.cal_clicked||null,
  apps:apps.filter((a:any)=>!disabled.includes(a.client)).map((a:any)=>({client:a.client,lastSeen:a.last_seen?.toISOString?.()||a.last_seen}))};
}

/** Is a calendar app reading this person's GoToday calendar (or did they just tap "Add to …")? Then saved events
 *  are already in their calendar, and the calendar buttons say so. Off when sync is off, and a paused app
 *  doesn't count: nothing is syncing to it, so no page should claim the events are already in their calendar. */
export async function calendarConnected(userId:number|string):Promise<boolean>{
 const r=await db.query(`select 1 from users where id=$1 and coalesce(cal_enabled,true) and (cal_fetched_at is not null or cal_clicked_at>now()-interval '7 days')
  and (cal_client is null or not (cal_client = any(coalesce(cal_disabled,'{}'))))
  and (cal_clicked is null or not (cal_clicked = any(coalesce(cal_disabled,'{}'))))
  union all select 1 from calendar_clients c join users u on u.id=c.user_id where c.user_id=$1 and coalesce(u.cal_enabled,true)
  and not (c.client = any(coalesce(u.cal_disabled,'{}'))) limit 1`,[userId]).catch(()=>({rowCount:0}));
 return !!r.rowCount;
}
