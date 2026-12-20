import Link from "next/link";
import SiteHeader from "../components/SiteHeader";
import type {Metadata} from "next";
import {currentUser,calendarToken} from "../../lib/auth";
import {db} from "../../lib/db";
import {savedEvents,followedSeries,calendarStatus,followedPlaceholder,type MyEventRow,type Followed} from "../../lib/me";
import {fmtDate,fmtTime,isAllDay} from "../../lib/event-detail";
import SaveButton from "../components/SaveButton";
import {GuestSaved,GuestCreated,CalendarLinks,Unfollow,SignedInNote} from "./parts";
import {eventsOfUser,communityToCard} from "../../lib/community";
import {highlightCreated} from "../../lib/createChoice";
import EventCard from "../components/EventCard";
import ShareButton from "../components/ShareButton";
import CalendarChoice from "../components/CalendarChoice";
import {stockPicture} from "../../lib/stockPhotos";
import {existingImageKeys} from "../../lib/images";
import {getLang} from "../../lib/lang-server";
import {tFor,LOCALE} from "../../lib/i18n";
import {LangSetting} from "../components/Lang";
import BfcacheRefresh from "../components/BfcacheRefresh";
export const dynamic="force-dynamic";
export const metadata:Metadata={title:"My GoToday",robots:{index:false}};

const SITE=process.env.NEXT_PUBLIC_SITE_URL||"https://www.mygotoday.com";
const when=(r:MyEventRow,loc:string)=>`${fmtDate(r.start,{weekday:"short",month:"short",day:"numeric"},r.tz,loc)}${isAllDay(r.start,r.tz)?"":` · ${fmtTime(r.start,r.tz,loc)}`}`;
const longDate=(d:string,loc:string)=>new Date(d+"T12:00:00Z").toLocaleDateString(loc,{month:"long",day:"numeric",year:"numeric",timeZone:"UTC"});

export default async function Me({searchParams}:{searchParams?:Promise<{deleted?:string;created?:string}>}){
 const user=await currentUser().catch(()=>null);
 const lang=await getLang(),t=tFor(lang),loc=LOCALE[lang];
 const head=<SiteHeader me={false}/>;
 const justDeleted=(await searchParams)?.deleted==="1";
 const createdParam=(await searchParams)?.created;
 const deletedNote=justDeleted?<div className="okMsg">{t("Event deleted.")}</div>:null;

 if(!user)return <main className="detail">{head}<BfcacheRefresh/>
  <div className="detailWrap">
   <section className="detailCard"><div className="detailBody">
    <h1>{t("My GoToday")}</h1>
    {deletedNote}
    <div className="meCreate"><Link className="btn primary" href="/create">+ {t("Create event")}</Link></div>
    <GuestSaved/>
    <GuestCreated/>
    <div className="perk">
     <h2>{t("Get more with a free account")}</h2>
     <ul>
      <li><b>{t("Saved events on every device")}</b> — {t("your phone and computer stay in sync.")}</li>
      <li><b>{t("Your events in one place")}</b> — {t("events you create are listed here with their share and manage links, on any device.")}</li>
      <li><b>{t("Remind me next year")}</b> — {t("when a festival or fair you liked comes back, its new date shows up for you as soon as it's announced.")}</li>
      <li><b>{t("Your own GoToday calendar")}</b> — {t("subscribe once in Google or Apple Calendar and everything you save appears there by itself.")}</li>
      <li><b>{t("Your language everywhere")}</b> — {t("pick English, Español or Русский once and GoToday uses it on all your devices.")}</li>
     </ul>
     <Link className="btn primary" href="/signin">{t("Sign in or create an account")}</Link>
    </div>
   </div></section>
  </div></main>;

 const [saved,following,token,created]=await Promise.all([savedEvents(user.id,30),followedSeries(user.id),calendarToken(user),eventsOfUser(user.id)]);
 const cal=await calendarStatus(user.id).catch(()=>({clickedAt:null,clicked:null,apps:[]}));
 const today=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York"}).format(new Date());
 const upcoming=saved.filter(r=>r.date>=today),past=saved.filter(r=>r.date<today).reverse();
 // Pictures for saved rows, the same way the search cards pick them: the stored picture when it's
 // one of ours, otherwise a matching library photo (an outside link is never shown raw here).
 // Followed series' last occurrences are in here too, so a "Date TBA" card can show last year's photo.
 // A stored copy can be gone (a purge deleted bytes a borrowed picture still points at): like the
 // search listing, verify the copies this page uses and swap any missing one for a library photo,
 // and give every picture a library backup — so a card never falls back to the emoji tile.
 const picRows=[...upcoming,...past,...following.map(f=>f.next).filter((x):x is MyEventRow=>!!x),...following.map(f=>f.last).filter((x):x is MyEventRow=>!!x)];
 const picById=new Map(picRows.map(r=>[r.id,r]));
 const savedPics=new Map<number,string>(),savedBackup=new Map<number,string>();
 const stockFor=(r:MyEventRow,avoid?:Set<string>)=>stockPicture({title:r.title,desc:r.description,source:r.source,venue:r.venue},avoid).catch(()=>"");
 await Promise.all(picRows.map(async r=>{
  const p=r.image&&!/^https?:/.test(r.image)?r.image:await stockFor(r);
  if(p)savedPics.set(r.id,p);
 }));
 const ownKeys=[...new Set([...savedPics.values()].map(v=>{const m=/^\/img\/([0-9a-f]{24})$/.exec(v||"");return m?m[1]:null}).filter((x):x is string=>!!x))];
 if(ownKeys.length){
  const have=await existingImageKeys(ownKeys);
  for(const [id,img] of [...savedPics]){
   const m=/^\/img\/([0-9a-f]{24})$/.exec(img||"");
   if(m&&!have.has(m[1])){
    const r=picById.get(id)!;
    const p=await stockFor(r,new Set([img]));
    if(p)savedPics.set(id,p);else savedPics.delete(id);
   }
  }
 }
 await Promise.all([...savedPics].map(async ([id,img])=>{
  const r=picById.get(id)!;
  const p=await stockFor(r,new Set([img]));
  if(p)savedBackup.set(id,p);
 }));
 // My events: upcoming (soonest first) on top, past ones right after — always visible, no fold away.
 // A repeating event counts as upcoming.
 const isPast=(c:any)=>c.date<today&&!(c.repeat&&c.repeat.kind&&c.repeat.kind!=="none");
 const isRepeating=(c:any)=>!!(c.repeat&&c.repeat.kind&&c.repeat.kind!=="none");
 // Just created: that event goes first, with the section open, so landing back here
 // from the create flow shows the new card on top — the card is the confirmation.
 const {highlighted,rest}=highlightCreated(created,createdParam??null);
 const createdNote=!highlighted?null:highlighted.visibility==="private"?t("Your private event is ready.")
  :highlighted.status==="pending"?t("Your event is waiting for a quick review.")
  :highlighted.status==="live"?t("Your event is live."):null;
 const repeats=rest.filter(isRepeating).sort((a,b)=>a.date.localeCompare(b.date)),myPast=rest.filter(isPast);   // repeats keep Manage
 const upcomingOnce=rest.filter(c=>!isPast(c)&&!isRepeating(c)).sort((a,b)=>a.date.localeCompare(b.date));   // one-time events still to come
 const feed=`${SITE.replace(/^https?:\/\//,"")}/cal/${token}.ics`;
 // One card for any saved/followed event row: same photo, Free/Paid overlay and chips.
 const rowCard=(r:MyEventRow)=>({id:`db-${r.id}`,title:r.cancelled?t("Cancelled")+": "+r.title:r.title,city:r.city,venue:r.venue||undefined,date:r.date,time:r.time,image:savedPics.get(r.id)||"",backupImage:savedBackup.get(r.id)||undefined,category:r.category,genre:r.genre,desc:r.description,tags:r.tags,source:r.source,isFree:r.isFree,facets:r.facets,ageMin:r.ageMin,ageMax:r.ageMax,registration:r.registration});
 // Saved events use the real search card: same photo, Free/Paid overlay and chips.
 const savedCard=(r:MyEventRow)=>{
  const card=rowCard(r);
  return <EventCard key={r.id} e={card} href={`/events/db-${r.id}`} cancelled={r.cancelled} actions={<>
   <a className="primary" href={`/events/db-${r.id}`}>{t("View details")}</a>
   <SaveButton compact item={{id:`db-${r.id}`,title:r.title,date:r.date}}/>
   <CalendarChoice compact id={`db-${r.id}`} base={`/events/db-${r.id}`}/>
   <ShareButton title={r.title} text={`${r.title} — ${when(r,loc)} · ${r.venue||r.city}`} url={`${SITE}/events/db-${r.id}`}/>
  </>} />;
 };
 // Followed series use the same card for their next date. No next date yet: a plain
 // card in the same shape — "Date TBA", no cost badge — showing the last occurrence's
 // photo (it updates to the new photo on its own once the next date is announced),
 // or a text note when there truly is no photo — never the pin tile.
 const remindCard=(f:Followed)=>{
  if(f.next){
   const r=f.next,card=rowCard(r);
   return <EventCard key={f.seriesId} e={card} href={`/events/db-${r.id}`} cancelled={r.cancelled} actions={<>
    <a className="primary" href={`/events/db-${r.id}`}>{t("View details")}</a>
    <Unfollow series={f.seriesId}/>
   </>} />;
  }
  const desc=`${f.last?`${t("last time")} ${longDate(f.last.date,loc)} · `:""}${t("We'll add it as soon as it's listed.")}`;
  const p=followedPlaceholder(f,desc,t("Photo coming once the next date is announced"),f.last?savedPics.get(f.last.id):undefined,f.last?savedBackup.get(f.last.id):undefined);
  return <EventCard key={f.seriesId} e={p.card} href={p.href??undefined} hideCost={p.hideCost} photoNote={p.photoNote} actions={<Unfollow series={f.seriesId}/>}/>;
 };
 // My events use the same card; the status that used to be a sentence in the row is a
 // badge on the photo, and RSVP counts sit under the venue line.
 const statusLabel=(c:any)=>c.visibility==="private"?t("Private"):c.status==="live"?t("Live"):c.status==="pending"?t("In review"):c.status==="rejected"?t("Not approved"):c.status;
 const myCard=(c:any,past:boolean)=>{
  const card=communityToCard(c);
  const rsvp=c.rsvpCounts&&(c.rsvpCounts.going+c.rsvpCounts.maybe+c.rsvpCounts.no)>0
   ?<span className="rsvpCount">👥 {c.rsvpCounts.going} {t("going")}{c.rsvpCounts.maybe?` · ${c.rsvpCounts.maybe} ${t("maybe")}`:""}{c.rsvpCounts.no?` · ${c.rsvpCounts.no} ${t("can't go")}`:""}{c.newReplies>0&&<em className="newBadge">{c.newReplies} {t("new")}</em>}</span>:undefined;
  return <EventCard key={c.id} e={card} href={`/e/${c.shareToken}`} statusBadge={statusLabel(c)} extra={rsvp} actions={<>
   <a className="primary" href={`/e/${c.shareToken}`}>{t("View details")}</a>
   <ShareButton title={c.title} text={`${c.title} — ${longDate(c.date,loc)}${c.startTime?` · ${c.startTime}`:""}${c.venue?` · ${c.venue}`:""}`} url={`${SITE}/e/${c.shareToken}`}/>
   {past
    ?c.ownerToken&&<Link className="btn ghost small" href={`/create?from=${c.ownerToken}`}>{t("Repost")}</Link>
    :c.ownerToken&&<Link className="btn ghost small" href={`/manage/${c.ownerToken}`}>{t("Manage")}</Link>}
  </>} />;
 };

 return <main className="detail">{head}<BfcacheRefresh/>
  <div className="detailWrap">
   <section className="detailCard"><div className="detailBody">
    <SignedInNote name={user.name}/>
    <h1>{t("My GoToday")}</h1>
    {deletedNote}
    <p className="lead">{user.name?t("Hi {name}!",{name:user.name.split(" ")[0]}):t("Hi!")} {t("Here's what you've saved and your next-year reminders.")}</p>
    <div className="meCreate"><Link className="btn primary" href="/create">+ {t("Create event")}</Link></div>

    <section className="meSection">
     <details open>
      <summary>{t("Saved|list")} <span className="count">{upcoming.length}</span></summary>
      {upcoming.length===0?<p className="muted">{t("Nothing saved yet. Tap the ♡ on any event to save it here.")}</p>
      :<div className="grid">{upcoming.map(r=>savedCard(r))}</div>}
      {past.length>0&&<details className="mePast"><summary>{t("Recently passed")} ({past.length})</summary><div className="grid">{past.map(r=>savedCard(r))}</div></details>}
     </details>
    </section>

    <section className="meSection">
     <details>
      <summary>{t("Remind me next year")} <span className="count">{following.length}</span></summary>
      {following.length===0?<p className="muted">{t("On a festival, fair or other yearly event, tap 🔔 “Remind me next year” and we'll keep track of it for you, year after year.")}</p>
      :<div className="grid">{following.map(f=>remindCard(f))}</div>}
     </details>
    </section>

    <section className="meSection">
     <details open={highlighted!==undefined}>
      <summary>{t("My events")} <span className="count">{created.length}</span></summary>
      {createdNote&&<div className="okMsg">{createdNote}</div>}
      {created.length===0?<p className="muted">{t("No events yet.")} <Link href="/create?private=1">{t("Create a private event")}</Link> — {t("only people with the link can see it.")}</p>
      :<>{highlighted&&myCard(highlighted,isPast(highlighted))}
       {upcomingOnce.length>0&&<div className="grid">{upcomingOnce.map(c=>myCard(c,false))}</div>}
       {repeats.length>0&&<><p className={upcomingOnce.length>0?"muted meGroupLabel":"muted"}>{t("Repeats every year")} ({repeats.length})</p><div className="grid">{repeats.map(c=>myCard(c,false))}</div></>}
       {myPast.length>0&&<><p className={upcomingOnce.length>0||repeats.length>0?"muted meGroupLabel":"muted"}>{t("Past events")} ({myPast.length})</p><div className="grid">{myPast.map(c=>myCard(c,true))}</div></>}</>}
     </details>
    </section>

    <hr className="meDivider"/>
    <h2 className="meSettingsH">{t("Settings")}</h2>
    <section className="meSection">
     <h2>{t("Your GoToday calendar")}</h2>
     <p className="muted">{t("Subscribe once and every event you save shows up in your calendar by itself.")}</p>
     <CalendarLinks feed={feed} initial={cal}/>
    </section>

    <section className="meSection">
     <h2>{t("Language")}</h2>
     <p className="muted">{t("GoToday uses this language on every device where you're signed in.")}</p>
     <LangSetting/>
    </section>

    <div className="meFoot"><span>{t("Signed in as")} <b>{user.email}</b></span><form action="/api/auth/signout" method="post"><button className="btn ghost small" type="submit">{t("Sign out")}</button></form></div>
    <p className="authFine"><Link href="/privacy">{t("Privacy")}</Link> · <Link href="/terms">{t("Terms")}</Link></p>
   </div></section>
  </div></main>;
}
