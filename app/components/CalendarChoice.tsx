"use client";
import {useEffect,useState} from "react";
import AddToCalendar,{type CalDay} from "./AddToCalendar";
import {useT} from "./Lang";
import {loadMe,onSavedChange,recordCalAdd} from "./saved";

/** The calendar button. Adding is its own action, separate from saving: the heart never
 *  puts anything in a calendar, and this button is the only way an event gets there.
 *  For someone whose GoToday calendar is connected, an event they added with this button
 *  is in that calendar (and stays up to date), so a single-day event says so instead of
 *  offering a second, one-time copy. A multi-day event never locks: its menu always
 *  opens on the day picker, so another day of the run can be added whenever it's wanted
 *  — a picked day in the past never blocks picking the next one. */
export default function CalendarChoice({base,id,connected:given,compact=false,days,date}:{base:string;id:string;connected?:boolean;compact?:boolean;days?:CalDay[];date?:string}){
 // The event page knows already; cards ask once per page (shared with the Save buttons).
 const [connected,setConnected]=useState(!!given);
 const [added,setAdded]=useState<string[]>([]);
 useEffect(()=>{
  let live=true;
  const f=()=>loadMe().then(m=>{if(!live)return;if(given===undefined)setConnected(!!m.calConnected);setAdded(m.calAdds?.[id]||[])});
  f();const off=onSavedChange(f);return()=>{live=false;off()};
 },[given,id]);
 const {t}=useT();
 const multi=!!days&&days.length>1;
 const tip=t("Events you add with the Calendar button go to your GoToday calendar and stay up to date. Google Calendar can take up to a day to show new ones; tap to see My GoToday.");
 if(connected&&added.length&&!multi){
  if(compact)return <div className="cal compact"><a className="calBtn inCal" href="/me" title={tip} aria-label={t("In your GoToday calendar")}>
   <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><polyline points="8.5 15.5 11 18 15.5 13.5"/></svg></a></div>;
  return <a className={`calBtn inCal${compact?" compact":""}`} href="/me" title={tip}>✓ <span className="wideOnly">{t("In your GoToday calendar")}</span><span className="narrowOnly">{t("In calendar")}</span></a>;
 }
 return <AddToCalendar base={base} compact={compact} days={days} addedDates={added} defaultDate={date} onAdd={d=>{if(d)void recordCalAdd(id,d)}}/>;
}
