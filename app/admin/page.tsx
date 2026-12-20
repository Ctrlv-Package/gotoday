"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
// Review public events the automatic check flagged. Uses the INGESTION_SECRET (kept only in this tab).
type P={id:number;title:string;description:string;date:string;startTime:string;venue:string;address:string;city:string;hostName:string;link:string;reviewReason:string|null;shareUrl:string};
type Q={id:number;title:string;city:string;venue:string;date:string;source:string;reasons:string[]};
type R={id:number;kind:string;eventId:number;title:string;link:string|null;reason:string;note:string;createdAt:string};
export default function Admin(){
 const [secret,setSecret]=useState(""),[list,setList]=useState<P[]|null>(null),[err,setErr]=useState("");
 const [held,setHeld]=useState<Q[]|null>(null),[flagged,setFlagged]=useState<Q[]>([]),[heldErr,setHeldErr]=useState("");
 const [reports,setReports]=useState<R[]|null>(null),[reportsErr,setReportsErr]=useState("");
 const [showFlagged,setShowFlagged]=useState(false);
 // Fix a card: its real event page and registration note, when the source doesn't publish them (kept across re-reads).
 const [fix,setFix]=useState({event:"",url:"",reg:"",all:false}),[fixMsg,setFixMsg]=useState("");
 async function saveFix(){setFixMsg("Saving…");
  const id=(fix.event.match(/(?:db-)?(\d{3,})\s*$/)||fix.event.match(/events\/(?:db-)?(\d+)/))?.[1];
  if(!id){setFixMsg("Paste the GoToday event link (…/events/db-123…).");return}
  const r=await fetch("/api/admin/cardfix",{method:"POST",headers:{authorization:`Bearer ${secret}`,"content-type":"application/json"},
   body:JSON.stringify({id,url:fix.url.trim()||undefined,registrationText:fix.reg.trim()||undefined,registrationUrl:/register|reserve|ticket|signup|eventbrite/i.test(fix.url)?fix.url.trim():undefined,all:fix.all})});
  const d=await r.json().catch(()=>({}));setFixMsg(d.ok?`Saved for "${d.event}" (${d.dates} date${d.dates===1?"":"s"}). It stays after every update.`:`Couldn't save: ${d.error||r.status}`)}
 // Re-read one event's official page for its "Good to know" note (proof of residency, ID, age limit,
 // tickets/registration). For listings ingested before the note existed.
 const [reRead,setReRead]=useState(""),[reReadMsg,setReReadMsg]=useState("");
 async function doReRead(){setReReadMsg("Reading…");
  const id=(reRead.match(/(?:db-)?(\d{3,})\s*$/)||reRead.match(/events\/(?:db-)?(\d+)/))?.[1];
  if(!id){setReReadMsg("Paste the GoToday event link (…/events/db-123…).");return}
  const r=await fetch("/api/admin/reread",{method:"POST",headers:{authorization:`Bearer ${secret}`,"content-type":"application/json"},body:JSON.stringify({id})});
  const d=await r.json().catch(()=>({}));setReReadMsg(!d.ok?`Couldn't re-read: ${d.error||r.status}`:d.found?`Saved for "${d.event}": ${d.goodToKnow}`:`"${d.event}" — its official page states no requirement.`)}
 // Set a photo for one event: a real photo (a flyer the source never stored) instead
 // of the library substitute. Stored whole, never cropped; only that event changes.
 const [photo,setPhoto]=useState({event:"",url:"",file:null as File|null}),[photoMsg,setPhotoMsg]=useState("");
 async function doSetPhoto(){setPhotoMsg("Saving…");
  const id=(photo.event.match(/(?:db-)?(\d{3,})\s*$/)||photo.event.match(/events\/(?:db-)?(\d+)/))?.[1];
  if(!id){setPhotoMsg("Paste the GoToday event link (…/events/db-123…).");return}
  let r:Response;
  if(photo.file){const fd=new FormData();fd.append("id",id);fd.append("file",photo.file);
   r=await fetch("/api/admin/images",{method:"POST",headers:{authorization:`Bearer ${secret}`},body:fd})}
  else{if(!photo.url.trim()){setPhotoMsg("Paste an image URL or choose a file.");return}
   r=await fetch("/api/admin/images",{method:"POST",headers:{authorization:`Bearer ${secret}`,"content-type":"application/json"},body:JSON.stringify({id,imageUrl:photo.url.trim()})})}
  const d=await r.json().catch(()=>({}));setPhotoMsg(d.ok?`Photo set for "${d.title}".`:`Couldn't set the photo: ${d.error||r.status}`)}
 useEffect(()=>{try{const s=sessionStorage.getItem("gotoday:admin");if(s){setSecret(s);load(s)}}catch{}},[]);
 async function load(s=secret){setErr("");const r=await fetch("/api/admin/community",{headers:{authorization:`Bearer ${s}`},cache:"no-store"});const d=await r.json().catch(()=>({}));
  if(!d.ok){setErr(d.error||"Couldn't load");setList(null);return}try{sessionStorage.setItem("gotoday:admin",s)}catch{}setList(d.pending);
  const q=await fetch("/api/admin/quarantine",{headers:{authorization:`Bearer ${s}`},cache:"no-store"}).then(r=>r.json()).catch(()=>({}));
  if(q.ok){setHeld(q.held);setFlagged(q.flagged);setHeldErr("")}else setHeldErr("Couldn't load held and flagged listings.");
  const rep=await fetch("/api/admin/reports",{headers:{authorization:`Bearer ${s}`},cache:"no-store"}).then(r=>r.json()).catch(()=>({}));
  if(rep.ok){setReports(rep.reports);setReportsErr("")}else setReportsErr("Couldn't load reports.")}
 async function decide(id:number,approve:boolean){await fetch("/api/admin/community",{method:"POST",headers:{authorization:`Bearer ${secret}`,"content-type":"application/json"},body:JSON.stringify({id,approve})});load()}
 async function decideQ(id:number,approve:boolean){await fetch("/api/admin/quarantine",{method:"POST",headers:{authorization:`Bearer ${secret}`,"content-type":"application/json"},body:JSON.stringify({id,approve})});load()}
 async function approveAllQ(){await fetch("/api/admin/quarantine",{method:"POST",headers:{authorization:`Bearer ${secret}`,"content-type":"application/json"},body:JSON.stringify({approveAll:true})});load()}
 async function dismissReport(id:number){await fetch("/api/admin/reports",{method:"POST",headers:{authorization:`Bearer ${secret}`,"content-type":"application/json"},body:JSON.stringify({id,resolve:true})});load()}
 async function clearAllFlags(){await fetch("/api/admin/quarantine",{method:"POST",headers:{authorization:`Bearer ${secret}`,"content-type":"application/json"},body:JSON.stringify({clearAllFlags:true})});load()}
 return <main className="detail"><header className="detailHeader"><div className="detailWrap row"><Link href="/?fresh=1" className="detailLogo">Go<span>Today</span></Link><a href="/admin/status" className="navLink">Source status</a></div></header>
  <div className="detailWrap"><article className="detailCard"><div className="detailBody">
   <h1>Events waiting for review</h1>
   {list===null?<form className="ef" onSubmit={e=>{e.preventDefault();load()}}><label className="efField">Ingestion secret<input type="password" value={secret} onChange={e=>setSecret(e.target.value)} autoComplete="off"/></label>{err&&<div className="efErrors">{err}</div>}<button className="btn primary">Open</button></form>
   :list.length===0?<p>Nothing waiting. 🎉</p>
   :<ul className="review">{list.map(p=><li key={p.id}><b>{p.title}</b><span>{p.date} {p.startTime} · {[p.venue,p.address,p.city].filter(Boolean).join(", ")}{p.hostName?` · by ${p.hostName}`:""}</span>
     {p.description&&<p>{p.description.slice(0,400)}</p>}{p.link&&<a href={p.link} target="_blank" rel="noreferrer nofollow">{p.link}</a>}
     <span className="muted">Check said: {p.reviewReason||"—"}</span>
     <div className="ctaRow"><button className="btn primary" onClick={()=>decide(p.id,true)}>Approve</button><button className="btn ghost" onClick={()=>decide(p.id,false)}>Reject</button><a className="btn ghost" href={p.shareUrl} target="_blank" rel="noreferrer">Preview</a></div></li>)}</ul>}
   {list!==null&&<><h2 style={{marginTop:28}}>Held for quality review</h2>
    <p className="muted">Ingested listings the quality gate held instead of publishing: borrowed pictures and Family/Kids labels with no family signal. A new source's first events publish unless flagged.</p>
    {heldErr?<p className="muted">{heldErr}</p>:held===null?<p className="muted">Loading…</p>:held.length===0?<p>Nothing held. 🎉</p>
    :<><div className="ctaRow"><button className="btn primary" onClick={approveAllQ}>Approve all</button></div>
     <ul className="review">{held.map(q=><li key={q.id}><b>{q.title}</b><span>{String(q.date||"").slice(0,10)} · {[q.venue,q.city].filter(Boolean).join(", ")}{q.source?` · ${q.source}`:""}</span>
      <span className="muted">Held for: {q.reasons.join(", ")}</span>
      <div className="ctaRow"><button className="btn primary" onClick={()=>decideQ(q.id,true)}>Approve</button><button className="btn ghost" onClick={()=>decideQ(q.id,false)}>Reject</button></div></li>)}</ul></>}
    <h2 style={{marginTop:28}}>Reports from visitors</h2>
    <p className="muted">Problems visitors flagged on event pages. A report never changes a listing by itself — dismiss it once you've checked, or fix the listing yourself.</p>
    {reportsErr?<p className="muted">{reportsErr}</p>:reports===null?<p className="muted">Loading…</p>:reports.length===0?<p>No reports. 🎉</p>
    :<ul className="review">{reports.map(r=><li key={r.id}><b>{r.title}</b><span>{r.reason} · {String(r.createdAt||"").slice(0,10)}{r.kind==="community"?" · community event":""}</span>
     {r.note&&<p>{r.note}</p>}
     <div className="ctaRow"><button className="btn ghost" onClick={()=>dismissReport(r.id)}>Dismiss</button>{r.link&&<a className="btn ghost" href={r.link} target="_blank" rel="noreferrer">Open event</a>}</div></li>)}</ul>}
    <h2 style={{marginTop:28}}>Fix a card</h2>
    <p className="muted">For what a source doesn't publish — the real event page (an Eventbrite link a calendar never mentions) and a registration note. Kept after every update.</p>
    <div className="ef">
     <label className="efField">GoToday event link<input value={fix.event} onChange={e=>setFix({...fix,event:e.target.value})} placeholder="https://www.mygotoday.com/events/db-3384566"/></label>
     <label className="efField">Real event page (optional)<input value={fix.url} onChange={e=>setFix({...fix,url:e.target.value})} placeholder="https://www.eventbrite.com/e/…"/></label>
     <label className="efField">Registration note (optional)<input value={fix.reg} onChange={e=>setFix({...fix,reg:e.target.value})} placeholder="Registration required · Free – reserve a spot"/></label>
     <label><input type="checkbox" checked={fix.all} onChange={e=>setFix({...fix,all:e.target.checked})}/> Every date of this event</label>
     <div className="ctaRow"><button className="btn primary" onClick={saveFix}>Save fix</button></div>{fixMsg&&<p className="muted">{fixMsg}</p>}
    </div>
    <h2 style={{marginTop:28}}>Re-read an event</h2>
    <p className="muted">For a listing ingested before "Good to know" existed: open its official page again and fill the note from what the page states. Nothing is written when the page states no requirement.</p>
    <div className="ef">
     <label className="efField">GoToday event link<input value={reRead} onChange={e=>setReRead(e.target.value)} placeholder="https://www.mygotoday.com/events/db-2806057"/></label>
     <div className="ctaRow"><button className="btn primary" onClick={doReRead}>Re-read event</button></div>{reReadMsg&&<p className="muted">{reReadMsg}</p>}
    </div>
    <h2 style={{marginTop:28}}>Set a photo</h2>
    <p className="muted">For an event whose listing never stored a real photo: put the organizer's flyer (or another real photo) on that one event, whole and uncropped. It replaces the library photo on the event page and on Remind-me cards, and it stays even after the event passes.</p>
    <div className="ef">
     <label className="efField">GoToday event link<input value={photo.event} onChange={e=>setPhoto({...photo,event:e.target.value})} placeholder="https://www.mygotoday.com/events/db-2937838"/></label>
     <label className="efField">Image URL<input value={photo.url} onChange={e=>setPhoto({...photo,url:e.target.value})} placeholder="https://…/flyer.jpg"/></label>
     <label className="efField">Or choose a file<input type="file" accept="image/*" onChange={e=>setPhoto({...photo,file:e.target.files?.[0]??null})}/></label>
     <div className="ctaRow"><button className="btn primary" onClick={doSetPhoto}>Set photo</button></div>{photoMsg&&<p className="muted">{photoMsg}</p>}
    </div>
    {held!==null&&<><h2 style={{marginTop:28}}>Live, but flagged ({flagged.length})</h2>
    <p className="muted">Already published listings carrying a flag (a flag never pulls a live listing; clearing it just drops the note). Hidden by default — these are notes, not work.</p>
    <div className="ctaRow"><button className="btn ghost" onClick={()=>setShowFlagged(!showFlagged)}>{showFlagged?"Hide":"Show"}</button>{flagged.length>0&&<button className="btn ghost" onClick={clearAllFlags}>Clear all flags</button>}</div>
    {showFlagged&&(flagged.length===0?<p>Nothing flagged. 🎉</p>
    :<ul className="review">{flagged.map(q=><li key={q.id}><b>{q.title}</b><span>{String(q.date||"").slice(0,10)} · {[q.venue,q.city].filter(Boolean).join(", ")}{q.source?` · ${q.source}`:""}</span>
     <span className="muted">Flagged for: {q.reasons.join(", ")}</span>
     <div className="ctaRow"><button className="btn ghost" onClick={()=>decideQ(q.id,true)}>Clear flag</button></div></li>)}</ul>)}</>}</>}
  </div></article></div></main>;
}
