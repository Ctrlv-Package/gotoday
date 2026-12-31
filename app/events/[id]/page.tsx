import Link from "next/link";
import SiteHeader from "../../components/SiteHeader";
import HeroImage from "../../components/HeroImage";
import {cleanAges,facetsFor,detailBadges} from "../../../lib/facets";
import {calendarConnected} from "../../../lib/me";
import SaveButton from "../../components/SaveButton";
import CalendarChoice from "../../components/CalendarChoice";
import FollowButton from "../../components/FollowButton";
import LoveButton from "../../components/LoveButton";
import TrustRow from "../../components/TrustRow";
import {loveStatsFor} from "../../../lib/love";
import LiveVote from "../../components/LiveVote";
import {publicVerdict,voteWindow,lastTimeVerdict,topTags} from "../../../lib/votes";
import {currentUser} from "../../../lib/auth";
import {db} from "../../../lib/db";
import {seriesOf,followable} from "../../../lib/series";
import {localParts} from "../../../lib/time";
import {occurrenceDays} from "../../../lib/event-days";
import type {Metadata} from "next";
import {headers} from "next/headers";
import {redirect} from "next/navigation";
import ShareButton from "./ShareButton";
import ReportButton from "../../components/ReportButton";
import {placeScore} from "../../../lib/places";
import {getLang} from "../../../lib/lang-server";
import {tFor,LOCALE} from "../../../lib/i18n";
type T=(s:string,v?:Record<string,string|number>)=>string;
import {loadEvent,liveOccurrenceId,loadRelated,fmtDate,fmtTime,timeRange,isAllDay,directionsUrl,mapEmbedUrl,whereText,displayCase,addressLine,venueName,ticketLinkState,type EventDetail} from "../../../lib/event-detail";

export const dynamic="force-dynamic";

// Same reading as the cards: a 5–11 guessed from a bare "Kids" label isn't shown as if the event said it.
function agesText(d:EventDetail,t:T){const c=cleanAges({title:d.title,desc:d.description,tags:d.tags,ageMin:d.ageMin,ageMax:d.ageMax});const e={ageMin:c.ageMin??null,ageMax:c.ageMax??null};if(e.ageMin==null||e.ageMax==null)return"";if(e.ageMin===0&&e.ageMax>=99)return t("All ages");if(e.ageMax>=99)return t("Ages {a}+",{a:e.ageMin});return e.ageMax<=1?t("Babies (0–1)"):t("Ages {a}–{b}",{a:e.ageMin,b:e.ageMax})}
function costText(e:EventDetail,t:T){if(e.isFree)return t("Free");const p=(e.priceText||"").trim();return p&&p.length<=140?p:""}
function sourceLabel(e:EventDetail){return e.source==="Ticketmaster"?"Ticketmaster":e.source}

export async function generateMetadata({params}:{params:Promise<{id:string}>}):Promise<Metadata>{
 const {id}=await params;const e=await loadEvent(id).catch(()=>null);
 if(!e)return{title:"Event · GoToday"};
 const description=`${fmtDate(e.start,undefined,e.tz)} · ${timeRange(e)} · ${e.venue||e.city}${e.isFree?" · Free":""}`;
 return{title:`${e.title} · GoToday`,description,alternates:{canonical:`/events/${encodeURIComponent(id)}`},openGraph:{title:e.title,description,siteName:"GoToday",type:"website",images:e.image?[{url:e.image}]:undefined},twitter:{card:e.image?"summary_large_image":"summary",title:e.title,description}};
}

export default async function EventPage({params}:{params:Promise<{id:string}>}){
 const {id}=await params;
 const lang=await getLang(),t=tFor(lang),loc=LOCALE[lang];
 const e=await loadEvent(id);
 if(!e){
  // A retired copy of an event that is still on (yesterday's date of a fair that runs
  // all week): send the visitor to the live copy instead of a dead end.
  const liveId=await liveOccurrenceId(id).catch(()=>null);
  if(liveId&&`db-${liveId}`!==id)redirect(`/events/db-${liveId}`);
  return <main className="detail"><div className="detailWrap"><Link href="/?fresh=1" className="detailLogo">Go<span>Today</span></Link><h1>{t("Event unavailable")}</h1><p>{t("This event may have ended or been removed.")}</p><Link href="/">{t("Find something else to do →")}</Link></div></main>;
 }
 // Events people created on GoToday live on their own page (RSVPs, host details).
 if(e.source==="GoToday Community"&&/\/e\/[\w-]+$/.test(e.officialUrl))redirect(new URL(e.officialUrl).pathname);
 const h=await headers(),origin=`${h.get("x-forwarded-proto")||"https"}://${h.get("host")}`,pageUrl=`${origin}/events/${encodeURIComponent(id)}`;
 const {otherDates,atVenue}=await loadRelated(e);
 // The days this event can be added to a calendar on: its own run (an exhibition's first
 // to last date), with separate listings for other dates folded in — a listing carries its
 // own exact times and page, so it wins its date over the run's span entry.
 const startDate=localParts(e.start,e.tz).date;
 const dayMap=new Map<string,{date:string;timeLabel?:string;base?:string}>(occurrenceDays(e,{loc}).map(d=>[d.date,{date:d.date,timeLabel:d.timeLabel||undefined}]));
 for(const o of otherDates){const od=localParts(o.start,e.tz).date;if(od===startDate)continue;dayMap.set(od,{date:od,timeLabel:isAllDay(o.start,e.tz)?undefined:fmtTime(o.start,e.tz,loc),base:`/events/db-${o.id}`})}
 const calDays=[...dayMap.values()].sort((a,b)=>a.date.localeCompare(b.date));
 // "Passed" means the event's day (its last day, if it runs several) is over in local time. On the day itself,
 // it only says it ended when the listing gives an end time that has gone by.
 const lastDay=localParts(e.end&&e.end>e.start?e.end:e.start,e.tz).date,todayLocal=localParts(new Date(),e.tz).date;
 const dayPassed=lastDay<todayLocal,endedToday=!dayPassed&&!!e.end&&e.end>e.start&&e.end.getTime()<Date.now();
 const ended=dayPassed||endedToday;
 // Only the town (or the organizer's own default, like its city hall) is known: don't send people there.
 const exactPlace=placeScore({venue:e.venue,address:e.address,city:e.city,source:e.source})>0||(!!e.address&&/\d/.test(e.address));
 const ages=agesText(e,t),cost=costText(e,t),map=exactPlace?mapEmbedUrl(e):null,where=whereText(e);
 // Follow (be told when it's back next year) is offered for events that come around now and then, not weekly ones.
 const user=await currentUser().catch(()=>null);
 const series=await seriesOf(e.id).catch(()=>null);
 const canFollow=!!series&&e.source!=="Ticketmaster"&&await followable(series,e.title,String(e.description||"")).catch(()=>false);
 // Their GoToday calendar is connected (a calendar app reads it, or they just added it): a day they
 // added with the Calendar button is already in it. Saving alone never puts an event there.
 const calConnected=!!user&&await calendarConnected(user.id);
 const following=!!(user&&series&&(await db.query("select 1 from follows where user_id=$1 and series_id=$2",[user.id,series]).catch(()=>({rowCount:0}))).rowCount);
 // Trust row: loves (this listing + its family), saves, follows — and whether you loved it.
 // Saves count only this listing here; the card adds its copies' saves too.
 const loveRows=(await db.query("select event_id,series_id,loved_year,count(*)::int as n from event_love where event_id=$1 or series_id=$2 group by event_id,series_id,loved_year",[e.id,series]).catch(()=>({rows:[]}))).rows;
 const love=loveStatsFor(loveRows.map((r:any)=>({event_id:r.event_id==null?null:Number(r.event_id),series_id:r.series_id==null?null:Number(r.series_id),loved_year:Number(r.loved_year),n:Number(r.n)})),{ids:[e.id],seriesIds:series?[series]:[],year:Number(localParts(e.start,e.tz).date.slice(0,4))});
 const saveCount=Number((await db.query("select count(*)::int as n from saved_events where event_id=$1",[e.id]).catch(()=>({rows:[{n:0}]}))).rows[0]?.n||0);
 const followCount=series?Number((await db.query("select count(*)::int as n from follows where series_id=$1",[series]).catch(()=>({rows:[{n:0}]}))).rows[0]?.n||0):0;
 const userLoved=!!(user&&(await db.query("select 1 from event_love where user_id=$1 and (event_id=$2 or series_id=$3)",[user.id,e.id,series]).catch(()=>({rowCount:0}))).rowCount);
 // Live "worth it" verdicts (lib/votes.ts): this occurrence's public verdict — null
 // until 3 people have voted, so the counts never reach the page below that — the
 // tags voters picked most, your own vote, and, for a returning event with no public
 // verdict of its own yet, the last edition's ("Last time: …").
 const voteAgg=(await db.query("select vote,count(*)::int as n from event_votes where event_id=$1 group by vote",[e.id]).catch(()=>({rows:[]}))).rows;
 let vUp=0,vDown=0;for(const r of voteAgg){if(Number(r.vote)===1)vUp=Number(r.n);else if(Number(r.vote)===-1)vDown=Number(r.n)}
 const verdict=publicVerdict(vUp,vDown);
 const voteTagCounts=verdict?(await db.query("select unnest(tags) as tag,count(*)::int as n from event_votes where event_id=$1 group by tag order by n desc",[e.id]).catch(()=>({rows:[]}))).rows:[];
 const yourVoteRow=user?(await db.query("select vote,tags from event_votes where user_id=$1 and event_id=$2",[user.id,e.id]).catch(()=>({rows:[]}))).rows[0]:null;
 const votePhase=voteWindow({start:e.start,end:e.end,tz:e.tz},new Date()).phase;
 let lastTime:{pct:number;total:number}|null=null;
 if(series&&!verdict){
  const past=(await db.query("select event_id,event_date::text as event_date,sum(case when vote=1 then 1 else 0 end)::int as up,sum(case when vote=-1 then 1 else 0 end)::int as down from event_votes where series_id=$1 and event_id<>$2 and event_date<$3::date group by event_id,event_date",[series,e.id,startDate]).catch(()=>({rows:[]}))).rows;
  const lt=lastTimeVerdict(past.map((r:any)=>({event_id:Number(r.event_id),event_date:String(r.event_date),up:Number(r.up),down:Number(r.down)})),e.id);
  if(lt)lastTime={pct:lt.pct,total:lt.total};
 }
 const regFull=/full/i.test(e.registrationText||"");
 // A ticket sale goes dead once the show starts (Ticketmaster stops online sales at
 // showtime), so a ticketed event that is on right now gets a label, not a buy button —
 // with the Ticketmaster page itself still one tap away, below it.
 const ticketState=ticketLinkState(e);
 // A separate sign-up link (Eventbrite etc.) gets its own button; otherwise registration happens on the event page itself.
 const directReg=!!e.registrationUrl&&e.registrationUrl!==e.officialUrl;
 const regWhere=/library/i.test(e.source)?"library":/parks/i.test(e.source)?"parks":"event";
 const paras=e.description.split(/\n+/).map(x=>x.trim()).filter(Boolean);
 // The same labels the list and its filters use (Kids for a festival with face painting and a bounce house, Free from
 // the text), not only the source's own tags.
 const fx:string[]=(()=>{try{return facetsFor({title:e.title,desc:e.description,tags:e.tags,source:e.source,venue:e.venue||"",ageMin:e.ageMin??undefined,ageMax:e.ageMax??undefined,isFree:e.isFree,priceText:e.priceText||undefined,category:e.category||undefined} as any)}catch{return []}})();

 // Event details in Google's format (schema.org Event): lets the listing show in Google's event results.
 const jsonLd={"@context":"https://schema.org","@type":"Event",name:e.title,startDate:(isAllDay(e.start,e.tz)?localParts(e.start,e.tz).date:e.start.toISOString()),
  ...(e.end&&e.end>e.start?{endDate:isAllDay(e.start,e.tz)?localParts(e.end,e.tz).date:e.end.toISOString()}:{}),
  eventStatus:"https://schema.org/EventScheduled",eventAttendanceMode:"https://schema.org/OfflineEventAttendanceMode",
  location:{"@type":"Place",name:e.venue||e.city,address:e.address||e.city,...(e.lat!=null&&e.lng!=null?{geo:{"@type":"GeoCoordinates",latitude:e.lat,longitude:e.lng}}:{})},
  ...(e.image&&!e.stockImage?{image:[e.image]}:{}),description:e.description.slice(0,500),url:`https://www.mygotoday.com/events/${encodeURIComponent(id)}`,
  organizer:{"@type":"Organization",name:sourceLabel(e),url:e.officialUrl},
  ...(e.isFree?{isAccessibleForFree:true,offers:{"@type":"Offer",price:0,priceCurrency:"USD",availability:"https://schema.org/InStock",url:e.officialUrl}}:{})};
 return <main className="detail">
  {!ended&&<script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify(jsonLd).replace(/</g,"\\u003c")}}/>}
  <SiteHeader/>
  <div className="detailWrap">
   <article className="detailCard">
    {e.image?<HeroImage src={e.image} backup={e.backupImage} stock={!!e.stockImage} note={t("Illustrative photo")}/>:null}
    <div className="detailBody">
     <div className="badges">
      {detailBadges({isFree:e.isFree,facets:fx as any,ages:ages||undefined,category:e.category||undefined,ended,dayPassed}).map(b=><span key={b.label} className={b.cls}>{t(b.label)}</span>)}
     </div>
     <h1>{e.title}</h1>
     <TrustRow worthGoing={love.worthGoing} loves={love.loves} lovedBefore={love.lovedBefore} saves={saveCount} follows={followCount}/>

     <div className="facts">
      <div className="fact"><div className="k">{t("When")}</div><div className="v">{fmtDate(e.start,undefined,e.tz,loc)}</div><div className="s">{timeRange(e,loc,t("All day"))}{e.recurrence?` · ${t("Repeats")} ${t(e.recurrence.toLowerCase())}`:""}</div></div>
      <div className="fact"><div className="k">{t("Where")}</div>{exactPlace
       ?<><div className="v">{e.venueId&&e.venue?<Link href={`/venues/${e.venueId}`}>{displayCase(venueName(e.venue,e.address))}</Link>:displayCase(venueName(e.venue,e.address)||e.city)}</div><div className="s">{addressLine(e.venue,e.address,e.city)}</div><a className="inline" href={directionsUrl(e)} target="_blank" rel="noreferrer">{t("Get directions")} ↗</a></>
       :<><div className="v">{e.city.replace(/,\s*[A-Z]{2}$/,"")||e.venue}</div><div className="s">{t("Exact location not listed. Check the official event page.")}</div></>}</div>
      {(cost||ages)&&<div className="fact"><div className="k">{ages?t("Cost & ages"):t("Cost")}</div><div className="v">{cost||t("See event page")}</div>{ages&&<div className="s">{ages}</div>}</div>}
     </div>

     {e.freeAssumed&&e.isFree&&<div className="goodToKnow" role="note"><span className="gtkIcon" aria-hidden="true">⚠️</span><div><b>{t("Marked as free")}</b><p>{t("No price information was found. Please confirm with the organizer.")}</p></div></div>}

     {e.registrationText&&<div className={`reg${regFull?" full":""}`}>
      <div><b>{t(e.registrationText.split(" · ")[0])}</b>{e.registrationText.includes(" · ")&&<span> · {e.registrationText.split(" · ").slice(1).map(x=>t(x)).join(" · ")}</span>}
       {!directReg&&e.source!=="Ticketmaster"&&<div className="regHow">{t(regWhere==="library"?"Tap Register on the library page to sign up.":regWhere==="parks"?"Tap Register on the parks page to sign up.":"Tap Register on the event page to sign up.")}</div>}</div>
      {directReg&&<a href={e.registrationUrl!} target="_blank" rel="noreferrer">{t("Register")} ↗</a>}
     </div>}

     <div className="ctaRow">
      {ticketState==="happening"
       ?<span className="happeningNow" role="status">● {t("Happening now")}</span>
       :<a className="btn primary" href={e.officialUrl} target="_blank" rel="noreferrer">{e.source==="Ticketmaster"?t("Tickets & details")+" ↗":e.registrationText&&!directReg&&!regFull?t(regWhere==="library"?"Register on library page":regWhere==="parks"?"Register on parks page":"Register on event page")+" ↗":t("Official event page")+" ↗"}</a>}
      {ticketState==="happening"&&<a className="ticketSecondary" href={e.officialUrl} target="_blank" rel="noreferrer">{t("View on Ticketmaster")} ↗</a>}
     </div>
     <p className="disclaimer">{t("Event details come from public sources and can change. GoToday doesn't organize these events or sell tickets — please confirm the time, place, and tickets with the organizer or venue before you go.")}</p>
     <div className="ctaGrid">
      <SaveButton item={{id:`db-${e.id}`,title:e.title,date:new Intl.DateTimeFormat("en-CA",{timeZone:e.tz}).format(e.start),venue:e.venue||e.city}}/>
      {!ended&&<CalendarChoice base={`/events/${encodeURIComponent(id)}`} id={`db-${e.id}`} connected={calConnected} days={calDays.length>1?calDays:undefined} date={startDate}/>}
      <ShareButton title={e.title} text={`${e.title} — ${fmtDate(e.start,undefined,e.tz,loc)}${isAllDay(e.start,e.tz)?"":`, ${fmtTime(e.start,e.tz,loc)}`} · ${e.venue||e.city}`}/>
     </div>
     <div className="ctaFollow">
      {canFollow&&<FollowButton id={`db-${e.id}`} signedIn={!!user} initial={following}/>}
      <LoveButton id={`db-${e.id}`} signedIn={!!user} initial={userLoved}/>
      <LiveVote id={`db-${e.id}`} signedIn={!!user} phase={votePhase} verdict={verdict} topTags={topTags(voteTagCounts.map((r:any)=>({tag:String(r.tag),n:Number(r.n)})))} yourVote={yourVoteRow?{vote:Number(yourVoteRow.vote),tags:Array.isArray(yourVoteRow.tags)?yourVoteRow.tags:[]}:null} lastTime={lastTime}/>
      <ReportButton kind="listing" id={e.id}/>
     </div>
     <p className="ctaHelp">♡ <b>{t("Save")}</b> {t("keeps it in My GoToday — saving never adds anything to your calendar")}{!ended?<> · 📅 <b>{t("Calendar")}</b> {t("adds the date you pick to your calendar")}</>:null}{canFollow?<> · 🔔 <b>{t("Remind me next year")}</b> {t("gets you next year's date as soon as it's announced")}</>:null}{<> · ♥ <b>{t("Loved it")}</b> {t("says you've been and it was great — it counts toward the event's \"Worth going\" tag")}</>}</p>

     {e.goodToKnow&&<div className="goodToKnow" role="note"><span className="gtkIcon" aria-hidden="true">⚠️</span><div><b>{t("Good to know")}</b><p>{e.goodToKnow}</p></div></div>}

     {paras.length>0&&<section className="about"><h2>{t("About this event")}</h2>{paras.map((p,i)=><p key={i}>{p}</p>)}</section>}

     {map&&<section className="mapBox"><h2>{t("Location")}</h2><p className="muted">{where}</p><iframe title={`${t("Map")}: ${venueName(e.venue,e.address)||e.city}`} src={map} loading="lazy" referrerPolicy="no-referrer-when-downgrade"/></section>}

     {otherDates.length>0&&<section className="related"><h2>{otherDates.some(o=>o.venue!==e.venue)?t("Other dates & locations"):t("Other dates")}</h2>
      <ul>{otherDates.map(o=><li key={o.id}><Link href={`/events/db-${o.id}`}><b>{fmtDate(o.start,{weekday:"short",month:"short",day:"numeric"},e.tz,loc)}</b><span>{isAllDay(o.start,e.tz)?t("All day"):fmtTime(o.start,e.tz,loc)}</span>{o.venue!==e.venue&&<span className="muted">{o.venue||o.city}</span>}</Link></li>)}</ul>
     </section>}

     {atVenue.length>0&&<section className="related"><h2>{t("More at {place}",{place:e.venue||""})}</h2>
      <ul>{atVenue.map(o=><li key={o.id}><Link href={`/events/db-${o.id}`}><b>{o.title}</b><span>{fmtDate(o.start,{weekday:"short",month:"short",day:"numeric"},e.tz,loc)}{isAllDay(o.start,e.tz)?"":" · "+fmtTime(o.start,e.tz,loc)}</span></Link></li>)}</ul>
     </section>}

     <p className="sourceNote">{t("Listed by")} <b>{sourceLabel(e)}</b>. {t("Details can change — check the official page before you go.")}</p>
    </div>
   </article>
  </div>
 </main>;
}
