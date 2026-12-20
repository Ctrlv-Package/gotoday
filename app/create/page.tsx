"use client";
import {useEffect,useState} from "react";
import SiteHeader from "../components/SiteHeader";
import EventForm,{EMPTY,type FormValues} from "../components/EventForm";
import {useT} from "../components/Lang";
import {myEvents,rememberEvent,type MyEvent} from "../components/myEvents";
import {trackEvent} from "../../lib/analytics";
import {CREATE_CHOICES,initialChoice,createdRedirect,type CreateChoice} from "../../lib/createChoice";

export default function CreatePage(){
 const {t}=useT();
 const [busy,setBusy]=useState(false),[mine,setMine]=useState<MyEvent[]>([]),[initial,setInitial]=useState<FormValues|null>(null);
 const [copied,setCopied]=useState(false);
 // Front door: one plain choice before any fields. A Repost or a pre-answered link skips it.
 const [choice,setChoice]=useState<CreateChoice|null>(null);
 useEffect(()=>{setMine(myEvents());const q=new URLSearchParams(location.search),start=initialChoice(location.search),from=q.get("from");
  setChoice(start.choice);
  // "Repost" from My events: start from that event (same name, place, details, picture), with a new date to pick.
  // Its stored choice is respected — no extra chooser step on a repost.
  if(from){fetch("/api/community/manage",{headers:{authorization:`Bearer ${from}`},cache:"no-store"}).then(r=>r.json()).then(d=>{
    if(!d?.ok){setInitial({...EMPTY,visibility:start.choice??"public"});return}
    const ev=d.event||{},keys=[...Object.keys(EMPTY),"categories","image","repeat","rsvp"];
    const init={...EMPTY,...Object.fromEntries(keys.filter(k=>ev[k]!==undefined).map(k=>[k,ev[k]])),date:""} as FormValues;
    setInitial(init);setChoice(init.visibility);setCopied(true);history.replaceState(null,"","/create")}).catch(()=>setInitial({...EMPTY,visibility:start.choice??"public"}));return}
  setInitial({...EMPTY,visibility:start.choice??"public"})},[]);
 async function create(v:FormValues){
  setBusy(true);
  try{const r=await fetch("/api/community",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(v)});const d=await r.json().catch(()=>({}));
   if(!d.ok)return d.errors||["Something went wrong. Please try again."];
   trackEvent("create_event");
   rememberEvent({title:d.title,date:d.date,shareUrl:d.shareUrl,manageUrl:d.manageUrl,visibility:d.visibility});
   // Done: back on My GoToday, with the new event as the card on top of My events.
   location.href=createdRedirect(d.shareUrl);return null;
  }catch{return["Couldn't reach GoToday. Check your connection and try again."]}finally{setBusy(false)}
 }
 return <main className="detail">
  <SiteHeader/>
  <div className="detailWrap">
   <article className="detailCard"><div className="detailBody">
    <h1>{t("Create an event")}</h1>
    <p className="lead">Share something happening near you, or set up a private invite for friends and family. No account needed.</p>
    {copied&&<p className="muted">Copied from your past event: pick a new date.</p>}
    {!choice&&initial&&<fieldset className="efVis">
     <legend>{t("What kind of event is it?")}</legend>
     {CREATE_CHOICES.map(c=><label key={c.id}>
      <input type="radio" name="createChoice" checked={false} onChange={()=>setChoice(c.id)}/>
      <b>{c.icon} {t(c.title)}</b><span>{t(c.desc)}</span></label>)}
    </fieldset>}
    {choice&&<p className="muted">{choice==="public"?"🌎 "+t("Public event"):"🔒 "+t("Private event")}{" · "}
     <button type="button" className="linkBtn small" onClick={()=>setChoice(null)}>{t("Change")}</button></p>}
    {/* The form stays mounted behind the chooser so going back to change the choice keeps what was typed. */}
    <div hidden={!choice}>
     {initial&&<EventForm initial={initial} visibility={choice??undefined} hideVisibility submitLabel={t("Create event")} busy={busy} onSubmit={create}/>}
    </div>
    {mine.length>0&&<section className="related"><h2>Events you created on this device</h2>
     <ul>{mine.map(m=><li key={m.manageUrl}><a href={m.manageUrl}><b>{m.title}</b><span>{m.date}</span><span className="muted">{m.visibility==="private"?"🔒 Private":"🌎 Public"} · Manage</span></a></li>)}</ul></section>}
   </div></article>
  </div>
 </main>;
}
