"use client";
import {useEffect,useState} from "react";
import {useT} from "./Lang";
import {isSaved,setSaved,onSavedChange,loadMe,type SavedItem} from "./saved";
import {trackEvent} from "../../lib/analytics";

/** Heart button: save an event to the account. Saving needs sign-in — a guest who taps
 *  is sent to sign in, and the save finishes when they come back. Saving only saves:
 *  it never adds anything to a calendar (that's the Calendar button's separate job). */
export default function SaveButton({item,compact=false}:{item:SavedItem;compact?:boolean}){
 const {t}=useT();
 const [on,setOn]=useState(false),[busy,setBusy]=useState(false),[mine,setMine]=useState(false);
 useEffect(()=>{let live=true;const check=()=>Promise.all([isSaved(item.id),loadMe()]).then(([v,m])=>{if(live){const own=!!m.mine?.includes(item.id);setMine(own);setOn(v||own)}});check();const off=onSavedChange(check);return()=>{live=false;off()}},[item.id]);
 // Came back from signing in after tapping Save as a guest: finish the save.
 useEffect(()=>{
  const u=new URL(location.href);
  if(u.searchParams.get("save")!==item.id)return;
  u.searchParams.delete("save");u.searchParams.delete("signedin");history.replaceState(null,"",u.pathname+(u.search||""));
  loadMe().then(m=>{if(m.signedIn&&!m.saved?.includes(item.id))setSaved(item,true).then(()=>trackEvent("save_event")).catch(()=>{})});
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 const toggle=async()=>{
  if(busy)return;
  // Guests don't get a browser-only save: sign in first, then the save lands in the
  // account, where My GoToday can actually show it.
  const m=await loadMe();
  if(!m.signedIn){
   const u=new URL(location.href);u.searchParams.set("save",item.id);
   location.href=`/signin?next=${encodeURIComponent(u.pathname+(u.search||""))}&why=save`;
   return;
  }
  setBusy(true);const next=!on;setOn(next);
  try{await setSaved(item,next);if(next)trackEvent("save_event")}catch{setOn(!next)}finally{setBusy(false)}
 };
 const label=on?t("Saved"):t("Save");
 // An event you created is already yours (in My GoToday and your calendar): the heart shows it, and leads to My events.
 if(mine)return <a href="/me" className={`saveBtn${compact?" compact":""} on`} aria-label={t("You created this event")} title={t("You created this event: it's in My GoToday and your calendar")}>
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.3-9.2C1.5 8.1 3.4 4.5 7 4.5c2 0 3.6 1.1 5 2.9 1.4-1.8 3-2.9 5-2.9 3.6 0 5.5 3.6 4.3 6.8-1.8 4.6-9.3 9.2-9.3 9.2z" fill="currentColor" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/></svg>
  {!compact&&<span>{label}</span>}
 </a>;
 return <button type="button" className={`saveBtn${compact?" compact":""}${on?" on":""}`} aria-pressed={on} aria-label={on?t("Remove from saved"):t("Save this event")} title={on?t("Saved — tap to remove"):t("Save this event")} onClick={toggle}>
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.3-9.2C1.5 8.1 3.4 4.5 7 4.5c2 0 3.6 1.1 5 2.9 1.4-1.8 3-2.9 5-2.9 3.6 0 5.5 3.6 4.3 6.8-1.8 4.6-9.3 9.2-9.3 9.2z" fill={on?"currentColor":"none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/></svg>
  {!compact&&<span>{label}</span>}
 </button>;
}
