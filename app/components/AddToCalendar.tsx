"use client";
import {useT} from "./Lang";
import {useEffect,useRef,useState} from "react";
import {trackEvent} from "../../lib/analytics";

// One "Add to calendar" button for every phone and computer. `base` is the event's page path
// (/events/db-123 or /e/<link>); calendar files and links hang off it.
// A multi-day event passes `days` (every day of its run still to come, from the event's own
// dates): the menu first asks which day, then every calendar choice adds THAT day — and the
// picked day stays picked, so someone with both Apple and Google calendars adds it to both
// without choosing again. Adding never locks: the button stays usable for the other days.
export type CalDay={date:string;timeLabel?:string;base?:string};
type Opt={key:string;label:string;sub:string;to?:string;ics?:boolean;newTab?:boolean};
function device(){if(typeof navigator==="undefined")return"";const u=navigator.userAgent;return/iPhone|iPad|iPod/.test(u)||(/Macintosh/.test(u)&&navigator.maxTouchPoints>1)?"ios":/Android/.test(u)?"android":/Macintosh/.test(u)?"mac":"other"}

export default function AddToCalendar({base,compact=false,days,addedDates,onAdd,defaultDate}:{base:string;compact?:boolean;days?:CalDay[];addedDates?:string[];onAdd?:(date:string|null)=>void;defaultDate?:string}){
 const {t,locale}=useT();
 const [open,setOpen]=useState(false),[dev,setDev]=useState(""),[picked,setPicked]=useState<CalDay|null>(null),box=useRef<HTMLDivElement>(null);
 useEffect(()=>setDev(device()),[]);
 useEffect(()=>{if(!open)return;const close=(e:MouseEvent)=>{if(box.current&&!box.current.contains(e.target as Node))setOpen(false)};const esc=(e:KeyboardEvent)=>{if(e.key==="Escape")setOpen(false)};document.addEventListener("mousedown",close);document.addEventListener("keydown",esc);return()=>{document.removeEventListener("mousedown",close);document.removeEventListener("keydown",esc)}},[open]);
 const multi=!!days&&days.length>1;
 const dayBase=picked?.base||base;
 const dayQ=picked&&!picked.base?`d=${picked.date}`:"";
 const href=(o:Opt)=>o.ics?`${dayBase}/calendar.ics${dayQ?`?${dayQ}`:""}`:`${dayBase}/add?to=${o.to}${dayQ?`&${dayQ}`:""}`;
 const opts:Opt[]=[
  {key:"apple",label:"Apple Calendar",sub:"iPhone, iPad, Mac",ics:true},
  {key:"google",label:"Google Calendar",sub:"Android, Gmail",to:"google",newTab:true},
  {key:"outlook",label:"Outlook.com",sub:"Hotmail, Live",to:"outlook",newTab:true},
  {key:"office",label:"Outlook 365",sub:t("Work or school"),to:"office",newTab:true},
  {key:"ics",label:t("Other calendar"),sub:t("Download .ics file"),ics:true},
 ];
 const best=dev==="ios"||dev==="mac"?"apple":dev==="android"?"google":"";
 const sorted=best?[...opts.filter(o=>o.key===best),...opts.filter(o=>o.key!==best)]:opts;
 const dayLabel=(d:string)=>{const s=new Intl.DateTimeFormat(locale,{weekday:"short",month:"short",day:"numeric"}).format(new Date(d+"T12:00:00"));return s.charAt(0).toUpperCase()+s.slice(1)};
 const showDays=multi&&!picked;
 return <div className={`cal${compact?" compact":""}`} ref={box}>
  <button type="button" className="calBtn" onClick={()=>setOpen(o=>!o)} aria-expanded={open} aria-haspopup="menu" aria-label={t("Add to calendar")} title={t("Add to calendar")}>
   <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="12" y1="14" x2="12" y2="18"/><line x1="10" y1="16" x2="14" y2="16"/></svg>
   {compact?null:<span><span className="wideOnly">{t("Add to calendar")}</span><span className="narrowOnly">{t("Calendar")}</span></span>}
  </button>
  {open&&<div className="calBackdrop" onClick={()=>setOpen(false)} aria-hidden/>}
  {open&&<div className="calMenu" role="menu">
   <div className="calHead"><b>{t("Add to calendar")}</b><button type="button" onClick={()=>setOpen(false)}>{t("Cancel")}</button></div>
   {showDays?<>
    <div className="calDayNote">{t("Which day?")}</div>
    <div className="calDays">
     {days!.map(d=><button type="button" key={d.date} className="calDay" onClick={()=>setPicked(d)}>
      <b>{dayLabel(d.date)}{addedDates?.includes(d.date)&&<em>{t("Added")}</em>}</b>
      <span>{d.timeLabel||t("All day")}</span>
     </button>)}
    </div>
   </>:<>
    {multi&&picked&&<button type="button" className="calDay calChange" onClick={()=>setPicked(null)}>
     <b>{dayLabel(picked.date)}</b><span>{picked.timeLabel||t("All day")} · {t("Change day")}</span>
    </button>}
    {sorted.map(o=><a key={o.key} role="menuitem" href={href(o)} target={o.newTab?"_blank":undefined} rel="noreferrer" onClick={()=>{trackEvent("add_to_calendar");onAdd?.(picked?picked.date:(defaultDate??null));setOpen(false)}}>
     <b>{o.label}{o.key===best&&<em>{t("This device")}</em>}</b><span>{o.sub}</span>
    </a>)}
   </>}
  </div>}
 </div>;
}
