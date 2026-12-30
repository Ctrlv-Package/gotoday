"use client";
import {useEffect,useState} from "react";
import {guestSaved,loadMe,onSavedChange,type SavedItem} from "../components/saved";
import {myEvents,type MyEvent} from "../components/myEvents";
import SaveButton from "../components/SaveButton";
import {useT} from "../components/Lang";
import {calWaiting} from "../../lib/time";

/** Guests: the events saved in this browser. */
export function GuestSaved(){
 const {t,locale}=useT();
 const [list,setList]=useState<SavedItem[]|null>(null);
 useEffect(()=>{const today=new Date().toLocaleDateString("en-CA",{timeZone:"America/New_York"});const f=()=>setList(guestSaved().filter(x=>!x.date||x.date>=today));f();return onSavedChange(f)},[]);
 if(list===null)return null;
 return <section className="meSection">
  <h2>{t("Saved on this device")} <span className="count">{list.length}</span></h2>
  {list.length===0?<p className="muted">{t("Tap the ♡ on any event to save it — saving asks you to sign in (it's free), so your events are here on every device, not just this browser.")}</p>
  :<ul className="meList">{list.map(x=><li key={x.id}>
    <a href={`/events/${x.id}`}><b>{x.title}</b><span>{x.date?new Date(x.date+"T12:00:00").toLocaleDateString(locale,{weekday:"short",month:"short",day:"numeric"}):""}{x.venue?` · ${x.venue}`:""}</span></a>
    <SaveButton compact item={x}/>
   </li>)}</ul>}
 </section>;
}

/** Guests: events created on this device (the create page remembers their links here). */
export function GuestCreated(){
 const {t,locale}=useT();
 const [list,setList]=useState<MyEvent[]|null>(null);
 useEffect(()=>{setList(myEvents())},[]);
 if(!list)return null;
 return <section className="meSection">
  <h2>{t("My events")} <span className="count">{list.length}</span></h2>
  {list.length===0?<p className="muted">{t("No events yet.")} <a href="/create?private=1" className="inlineLink">{t("Create a private event")}</a> — {t("only people with the link can see it.")}</p>
  :<ul className="meList">{list.map(x=><li key={x.manageUrl}>
    <a href={x.shareUrl}><b>{x.title}</b><span>{x.date?new Date(x.date+"T12:00:00").toLocaleDateString(locale,{weekday:"short",month:"short",day:"numeric"}):""}{x.visibility==="private"?" · "+t("Private"):""}</span></a>
    <a className="btn ghost small" href={x.manageUrl}>{t("Manage")}</a>
   </li>)}</ul>}
  {list.length>0&&<p className="muted small" style={{marginTop:8}}>{t("Saved on this device only. Sign in to see them on any device.")}</p>}
 </section>;
}

/** Right after signing in: move this browser's saved events into the account, then show the full list. */
export function SignedInNote({name}:{name?:string|null}){
 const {t}=useT();
 const [msg,setMsg]=useState("");
 useEffect(()=>{
  const had=guestSaved().length;
  // Events created on this device before signing in join the account (once).
  const made=myEvents().map(x=>x.manageUrl);
  let claimKey="gotoday:claimed";let done:string[]=[];try{done=JSON.parse(localStorage.getItem(claimKey)||"[]")}catch{}
  const todo=made.filter(u=>!done.includes(u));
  if(todo.length)fetch("/api/me/events",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({manageUrls:todo})}).then(r=>r.json()).then(d=>{
   try{localStorage.setItem(claimKey,JSON.stringify([...done,...todo].slice(-100)))}catch{}
   if(d?.claimed>0){setMsg(t("Added events you created on this device to My events: {n}",{n:d.claimed}));setTimeout(()=>location.reload(),1400)}
  }).catch(()=>{});
  loadMe(true).then(()=>{
   const u=new URL(location.href);
   if(had&&!guestSaved().length){setMsg(t("Moved saved events from this device into your account: {n}",{n:had}));setTimeout(()=>location.reload(),1200)}
   if(u.searchParams.has("signedin")){if(!had)setMsg((name?t("You're signed in, {name}!",{name:name.split(" ")[0]}):t("You're signed in!"))+" "+t("Your saved events, follows and calendar are now on every device you sign in on."));u.searchParams.delete("signedin");history.replaceState(null,"",u.pathname+(u.search||""))}
  });
 },[]);
 return msg?<p className="okNote" role="status">{msg}</p>:null;
}

/** Subscribe buttons for the personal calendar feed, with a clear status: nothing yet → waiting for the calendar app
 *  (with what to do there) → "Connected to Google Calendar" once that app actually reads the calendar.
 *  One toggle per app: pausing Apple Calendar stops syncing to Apple only — Google keeps going.
 *  The switch is the only way to add a calendar — there are no "Add to …" buttons (they did
 *  exactly what the switch does). A calendar you never added shows its switch off, and the
 *  switch works: flipping it on asks first, in an in-page prompt; only tapping "Add to …"
 *  there opens the provider's add page, and the switch stays on while waiting. It only
 *  shows Connected once the app's first fetch lands, and falls back off if that never
 *  happens — within 15 minutes, not hours. Nothing is typed into GoToday — the provider's
 *  own page handles sign-in. */
type CalStatus={enabled?:boolean;disabled?:string[];added?:string[];clickedAt?:string|null;clicked?:string|null;apps?:{client:string;lastSeen:string}[]};
const APPS=["Google Calendar","Apple Calendar","Outlook"] as const;
const HOW:Record<string,string>={
 "Google Calendar":"In the Google Calendar tab that opened, click “Add” to confirm. If Google says GoToday is already added, you're all set: it's already in your Google Calendar under “Other calendars”. Google checks for new events every few hours (sometimes up to a day), and this page shows ✓ Connected after its next check.",
 "Apple Calendar":"Your device should ask “Subscribe to this calendar?” — tap Subscribe. GoToday then appears in your Calendars list.",
 "Outlook":"In the Outlook tab that opened, click “Import” to confirm. GoToday then appears under “Other calendars”."};
const ago=(x:string,t:(s:string,v?:Record<string,string|number>)=>string)=>{const m=Math.round((Date.now()-new Date(x).getTime())/60000);return m<1?t("just now"):m<60?t("{n} min ago",{n:m}):m<1440?t("{n} h ago",{n:Math.round(m/60)}):t("{n} days ago",{n:Math.round(m/1440)})};
export function CalendarLinks({feed,initial}:{feed:string;initial:CalStatus}){
 const {t}=useT();
 const [link,setLink]=useState(feed),[copied,setCopied]=useState(false),[busy,setBusy]=useState(false),[st,setSt]=useState<CalStatus>(initial);
 // One switch per app (a missing value means on for every app, so existing
 // subscriptions keep working). Optimistic flip, reverts if the save fails.
 // An app added long ago keeps its switch — "added" has no 30-day window, so it
 // can't flip itself off. A calendar never added is off, and the switch works:
 // flipping it on opens the provider's add page and marks it waiting (the same
 // as tapping "Add to …"); flipping it off while waiting cancels the add.
 const [disabled,setDisabled]=useState<string[]>(initial.disabled||[]),[savingApp,setSavingApp]=useState<string|null>(null),[err,setErr]=useState(""),[promptApp,setPromptApp]=useState<string|null>(null); // the never-added app the prompt is asking about
 const addedList=st.added||initial.added||[];
 const flip=async(app:string)=>{
  if(savingApp)return;
  // Added (or already connected): the switch pauses and resumes sync, as before.
  if(addedList.includes(app)||apps.some(a=>a.client===app)){
   const nowOff=!disabled.includes(app);
   setDisabled(d=>nowOff?[...d,app]:d.filter(a=>a!==app));setErr("");setSavingApp(app);
   const r=await fetch("/api/me/calendar",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({app,enabled:!nowOff})}).then(r=>r.json()).catch(()=>null);
   setSavingApp(null);
   if(!r?.ok){setDisabled(d=>nowOff?d.filter(a=>a!==app):[...d,app]);setErr(t("Couldn't change the setting. Please try again."))}
   else if(Array.isArray(r.disabled))setDisabled(r.disabled);
   return;
  }
  // Never added, and waiting for its first fetch: flipping off cancels the add.
  if(waiting&&st.clicked===app){
   setSavingApp(app);
   await fetch("/api/me/calendar",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({clicked:null})}).catch(()=>{});
   setSt(s=>({...s,clicked:null,clickedAt:null}));setSavingApp(null);
   return;
  }
  // Never added, off: flipping on asks first — an in-page prompt, not a jump to the
  // provider's page. Only tapping "Add to …" in the prompt opens it, and the switch
  // stays off until then, so cancelling puts it straight back off.
  setPromptApp(app);
 };
 // The prompt's "Add to …": open the provider's add page now (still inside the tap, so
 // the browser lets it open), then mark it waiting like tapping "Add to …" used to.
 // A stale pause is cleared first. Cancelling the prompt changes nothing.
 const confirmAdd=async(app:string)=>{
  setPromptApp(null);
  const url=addHref(app);
  if(app==="Apple Calendar")window.location.href=url;else window.open(url,"_blank","noreferrer");
  setSavingApp(app);setErr("");
  if(disabled.includes(app)){const r=await fetch("/api/me/calendar",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({app,enabled:true})}).then(r=>r.json()).catch(()=>null);if(Array.isArray(r?.disabled))setDisabled(r.disabled)}
  clicked(app);setSavingApp(null);
 };
 const https=`https://${link}`,webcal=`webcal://${link}`;
 const google=`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`;
 const outlook=`https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(https)}&name=GoToday`;
 // Each calendar app is tracked on its own: someone can have GoToday in Google Calendar and Apple Calendar at once.
 const apps=st.apps||[],isOn=(app:string)=>apps.some(a=>a.client===app),isOff=(app:string)=>disabled.includes(app);
 const addHref=(app:string)=>app==="Google Calendar"?google:app==="Apple Calendar"?webcal:outlook;
 const addLabel=(app:string)=>app==="Google Calendar"?t("Add to Google Calendar"):app==="Apple Calendar"?t("Add to Apple Calendar"):t("Add to Outlook");
 // Waiting lasts 15 minutes (lib/time: calWaiting): if the app hasn't fetched by
 // then, the switch falls back off on its own.
 const waiting=calWaiting(st.clicked??null,st.clickedAt??null,apps,disabled);
 // While waiting, check every 15 seconds (for up to 15 minutes) whether the calendar app has started reading it.
 useEffect(()=>{if(!waiting)return;const start=Date.now();const t=setInterval(async()=>{
  if(Date.now()-start>15*60e3){clearInterval(t);return}
  const r=await fetch("/api/me/calendar",{cache:"no-store"}).then(r=>r.json()).catch(()=>null);if(r?.ok)setSt(r);
 },15000);return()=>clearInterval(t)},[waiting]);
 const clicked=(app:string)=>{if(isOn(app))return;setSt(s=>({...s,clickedAt:new Date().toISOString(),clicked:app}));fetch("/api/me/calendar",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({clicked:app})}).catch(()=>{})};
 const copy=async()=>{try{await navigator.clipboard.writeText(https);setCopied(true);setTimeout(()=>setCopied(false),2000)}catch{prompt(t("Copy your calendar link:"),https)}};
 const reset=async()=>{
  if(!confirm(t("Make a new calendar link? The old one stops working, so calendars subscribed with it stop updating. Use this if you shared the link by mistake.")))return;
  setBusy(true);const r=await fetch("/api/me/calendar",{method:"POST"}).then(r=>r.json()).catch(()=>null);setBusy(false);
  if(r?.token){setLink(link.replace(/\/cal\/[^/]+\.ics$/,`/cal/${r.token}.ics`));setSt({apps:[],added:[]})}
 };
 return <div className="calSub">
  {err&&<p className="authErr" role="alert">{err}</p>}
  {APPS.map(app=>{
   const off=isOff(app),connected=isOn(app),added=addedList.includes(app),lastSeen=apps.find(a=>a.client===app)?.lastSeen;
   return <div key={app} className="calApp">
    <div className="calAppInfo">
     <b>{t(app)}</b>
     {off?<span className="muted small">{t("Paused")}</span>
      :connected&&lastSeen?<span className="muted small">✓ {t("Connected to {app}",{app:t(app)})} <small>· {t("updated {when}",{when:ago(lastSeen,t)})}</small></span>
      :<span className="muted small">{t("Not connected yet")}</span>}
    </div>
    <button type="button" role="switch" aria-checked={(added||(waiting&&st.clicked===app))&&!off} aria-label={t(app)} className="switch" disabled={savingApp===app} onClick={()=>flip(app)}><span className="knob"/></button>
   </div>;
  })}
  {promptApp&&<div className="promptOverlay" role="dialog" aria-modal="true" aria-label={addLabel(promptApp)} onClick={()=>setPromptApp(null)}>
   <div className="promptCard" onClick={e=>e.stopPropagation()}>
    <button type="button" className="promptClose" aria-label={t("Cancel")} onClick={()=>setPromptApp(null)}>×</button>
    <h3>{addLabel(promptApp)}</h3>
    <p>{t(HOW[promptApp]||"Confirm in your calendar app.")}</p>
    <div style={{display:"flex",gap:8}}>
     <button type="button" className="btn primary" onClick={()=>confirmAdd(promptApp)}>{addLabel(promptApp)}</button>
     <button type="button" className="btn ghost" onClick={()=>setPromptApp(null)}>{t("Cancel")}</button>
    </div>
   </div>
  </div>}
  {waiting&&<div className="calStatus wait" role="status"><b><span className="spin" aria-hidden/> {t("Waiting for {app}…",{app:t(st.clicked||"")})}</b><span>{t(HOW[st.clicked||""]||"Confirm in your calendar app.")} {t("This page will say “Connected” as soon as it starts reading your GoToday calendar.")}</span></div>}
  {!apps.length&&!waiting&&<p className="calHint">{t("Already added GoToday to your calendar? This will say “✓ Connected” the next time your calendar app checks for updates (Google Calendar: within about a day).")}</p>}
  <div className="calSubBtns">
   <button type="button" className="btn ghost" onClick={copy}>{copied?t("Copied ✓"):t("Copy link")}</button>
  </div>
  <p className="authFine">{t("This link is private to you. Anyone with it can see the events in your GoToday calendar, so don't post it publicly.")} <button type="button" className="linkBtn small" disabled={busy} onClick={reset}>{t("Make a new link")}</button></p>
 </div>;
}

/** Stop following one event family. */
export function Unfollow({series}:{series:number}){
 const {t}=useT();
 const [gone,setGone]=useState(false);
 if(gone)return <span className="muted small">{t("Removed")}</span>;
 return <button type="button" className="linkBtn small" onClick={async()=>{const r=await fetch("/api/me/follow",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({series,on:false})});if(r.ok)setGone(true)}}>{t("Remove")}</button>;
}

/** Delete one of your own events from its expanded owner row: two taps to confirm,
 *  the same DELETE the manage page uses (Bearer owner token), then back to My
 *  GoToday with a full page load — browser Back can't restore a frozen copy of
 *  /me that still lists the event. */
export function DeleteMyEvent({ownerToken}:{ownerToken:string}){
 const {t}=useT();
 const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false);
 if(!confirm)return <button type="button" className="btn ghost small" onClick={()=>setConfirm(true)}>{t("Delete this event")}</button>;
 return <span className="meDeleteConfirm">
  <button type="button" className="btn dangerBtn" disabled={busy} onClick={async()=>{setBusy(true);try{const r=await fetch("/api/community/manage",{method:"DELETE",headers:{authorization:`Bearer ${ownerToken}`}});if((await r.json()).ok)window.location.href="/me?deleted=1"}finally{setBusy(false)}}}>{t("Yes, delete it")}</button>
  <button type="button" className="btn ghost" onClick={()=>setConfirm(false)}>{t("Cancel")}</button>
 </span>;
}
