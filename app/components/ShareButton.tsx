"use client";
import {useState} from "react";
import {useT} from "./Lang";

/** The search card's share button, as its own component so server pages (My GoToday)
 *  can offer it too: native share sheet when the device has one, otherwise copy the
 *  link (with a ✓ in the button so the copy is visible without a toast). */
export default function ShareButton({title,text,url}:{title:string;text:string;url:string}){
 const {t}=useT();
 const [done,setDone]=useState(false);
 const go=async()=>{
  try{if(navigator.share){await navigator.share({title,text,url});return}}catch(err:any){if(err?.name==="AbortError")return}
  try{await navigator.clipboard.writeText(`${text}\n${url}`);setDone(true);setTimeout(()=>setDone(false),2000)}catch{prompt(t("Copy this link:"),url)}
 };
 return <button type="button" className="share" title={t("Share")} onClick={go} aria-label={`${t("Share")}: ${title}`}>
  {done?"✓":<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>}
  <span className="shareTxt">{t("Share")}</span>
 </button>;
}
