"use client";
import {useEffect,useState} from "react";
import {useT} from "./Lang";
import {loadMe} from "./saved";
import {REPORT_REASONS} from "../../lib/reports";

/** "Report something wrong with this event" on a listing page; "Report a problem" on a
 *  community event page.
 *  Listing reports follow Pedro's process (Dec 31, 2026): they need an account — a guest
 *  who taps is sent to sign in, and the form opens when they come back (the Save and Follow
 *  buttons' pattern) — a report never changes the listing, and the next ingestion run of
 *  the event's source re-reads the event and settles the report on its own.
 *  Community reports stay anonymous (reason + optional note) and wait for a person. */
export default function ReportButton({kind,id}:{kind:"listing"|"community";id:number}){
 const {t}=useT();
 const [open,setOpen]=useState(false),[reason,setReason]=useState<string>(REPORT_REASONS[0]),[note,setNote]=useState(""),[busy,setBusy]=useState(false),[done,setDone]=useState(false),[err,setErr]=useState("");
 // Came back from signing in after tapping Report as a guest: open the form.
 useEffect(()=>{
  if(kind!=="listing")return;
  const u=new URL(location.href);
  if(u.searchParams.get("report")!=="1")return;
  u.searchParams.delete("report");u.searchParams.delete("signedin");history.replaceState(null,"",u.pathname+(u.search||""));
  loadMe().then(m=>{if(m.signedIn)setOpen(true)});
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 const toSignIn=()=>{
  const u=new URL(location.href);u.searchParams.set("report","1");
  location.href=`/signin?next=${encodeURIComponent(u.pathname+(u.search||""))}&why=report`;
 };
 async function start(){
  if(kind!=="listing"){setOpen(true);return}
  const m=await loadMe();
  if(!m.signedIn){toSignIn();return}
  setOpen(true);
 }
 async function send(){
  if(busy)return;setBusy(true);setErr("");
  try{
   const r=await fetch("/api/report",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({kind,id,reason,note})});
   const d=await r.json().catch(()=>({}));
   if(r.status===401){toSignIn();return}   // the session ended while the form was open
   if(!d.ok)throw new Error("");
   setDone(true);
  }catch{setErr(t("Couldn't send the report. Please try again."))}finally{setBusy(false)}
 }
 if(done)return <p className="muted">{t(kind==="listing"?"Thanks — we'll re-check this event against its source.":"Thanks — we'll take a look.")}</p>;
 if(!open)return <button type="button" className={kind==="listing"?"btn primary reportBtn":"btn ghost small"} onClick={start}>{t(kind==="listing"?"Report something wrong with this event":"Report a problem")}</button>;
 return <div className="reportForm">
  <div className="efField"><label>{t("What's wrong?")}</label><select value={reason} onChange={e=>setReason(e.target.value)}>{REPORT_REASONS.map(x=><option key={x} value={x}>{t(x)}</option>)}</select></div>
  <div className="efField"><label>{t("Details (optional)")}</label><textarea value={note} onChange={e=>setNote(e.target.value)} maxLength={500} rows={3}/></div>
  {err&&<div className="efErrors">{err}</div>}
  <div className="ctaRow"><button type="button" className="btn primary" disabled={busy} onClick={send}>{t("Send report")}</button><button type="button" className="btn ghost" onClick={()=>setOpen(false)}>{t("Cancel")}</button></div>
 </div>;
}
