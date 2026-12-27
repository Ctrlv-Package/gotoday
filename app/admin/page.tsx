"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {PLACE_CATEGORIES} from "../../lib/attractionsPure";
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
 // Places: corrections and overrides (the pipeline publishes by itself; this is
 // not a per-place gate). A place only saves as published with a real stored photo.
 type AP={slug:string;name:string;town:string;category:string;address:string|null;latitude:number|null;longitude:number|null;website:string|null;summaryLine:string|null;hoursUrl:string|null;setting:string|null;paid:boolean;description:string;goodToKnow:string|null;photoUrl:string|null;imageUrl:string|null;photoCredit:string|null;photoSource:string|null;status:string;untilDate:string|null;photoStatus:string|null;venueMatch:string|null;lastChecked:string|null;verifyNote:string|null};
 const [places,setPlaces]=useState<AP[]|null>(null),[placesErr,setPlacesErr]=useState("");
 const blankPlace={slug:"",name:"",town:"",category:"farm",address:"",latitude:"",longitude:"",website:"",summaryLine:"",hoursUrl:"",setting:"",paid:false,description:"",goodToKnow:"",photoUrl:"",photoCredit:"",photoSource:"",status:"published",untilDate:"",venueMatch:"",lastChecked:""};
 const [place,setPlace]=useState(blankPlace),[placeMsg,setPlaceMsg]=useState("");
 function pickPlace(slug:string){
  if(!slug){setPlace(blankPlace);return}
  const p=places?.find(x=>x.slug===slug);if(!p)return;
  setPlace({slug:p.slug,name:p.name,town:p.town,category:p.category,address:p.address||"",latitude:p.latitude==null?"":String(p.latitude),longitude:p.longitude==null?"":String(p.longitude),website:p.website||"",summaryLine:p.summaryLine||"",hoursUrl:p.hoursUrl||"",setting:p.setting||"",paid:!!p.paid,description:p.description||"",goodToKnow:p.goodToKnow||"",photoUrl:p.photoUrl||"",photoCredit:p.photoCredit||"",photoSource:p.photoSource||"",status:p.status||"published",untilDate:p.untilDate||"",venueMatch:p.venueMatch||"",lastChecked:p.lastChecked||""});
 }
 async function testPlacePhoto(){if(!place.slug){setPlaceMsg("Pick a place or enter a slug first.");return}
  setPlaceMsg("Testing photo…");
  const r=await fetch("/api/admin/places",{method:"POST",headers:{authorization:`Bearer ${secret}`,"content-type":"application/json"},body:JSON.stringify({slug:place.slug,photoUrl:place.photoUrl,test:true})});
  const d=await r.json().catch(()=>({}));setPlaceMsg(d.ok?`Photo OK — stored as ${d.stored}.`:`Couldn't store that photo: ${d.error||r.status}`)}
 async function savePlace(){if(!place.slug){setPlaceMsg("A slug is required (lowercase, e.g. tinez-farms).");return}
  setPlaceMsg("Saving…");
  const r=await fetch("/api/admin/places",{method:"POST",headers:{authorization:`Bearer ${secret}`,"content-type":"application/json"},body:JSON.stringify(place)});
  const d=await r.json().catch(()=>({}));setPlaceMsg(!d.ok?`Couldn't save: ${d.error||r.status}`:`Saved "${d.saved}" as ${d.status}${d.photoStatus?` (photo: ${d.photoStatus})`:""}${d.note?` — ${d.note}`:""}.`);if(d.ok)load()}
 async function clearPlaceFlag(slug:string){
  const r=await fetch("/api/admin/places",{method:"POST",headers:{authorization:`Bearer ${secret}`,"content-type":"application/json"},body:JSON.stringify({slug,clearFlag:true})});
  const d=await r.json().catch(()=>({}));setPlaceMsg(d.ok?`Flag cleared for "${d.cleared}".`:`Couldn't clear the flag: ${d.error||r.status}`);if(d.ok)load()}
 async function reverifyPlace(){if(!place.slug){setPlaceMsg("Pick a place first.");return}
  setPlaceMsg("Re-verifying photo…");
  const r=await fetch("/api/admin/places",{method:"POST",headers:{authorization:`Bearer ${secret}`,"content-type":"application/json"},body:JSON.stringify({slug:place.slug,reverify:true})});
  const d=await r.json().catch(()=>({}));setPlaceMsg(d.ok?`Photo re-verified for "${d.reverified}".`:`Couldn't re-verify: ${d.error||r.status}`);if(d.ok)load()}
 useEffect(()=>{try{const s=sessionStorage.getItem("gotoday:admin");if(s){setSecret(s);load(s)}}catch{}},[]);
 async function load(s=secret){setErr("");const r=await fetch("/api/admin/community",{headers:{authorization:`Bearer ${s}`},cache:"no-store"});const d=await r.json().catch(()=>({}));
  if(!d.ok){setErr(d.error||"Couldn't load");setList(null);return}try{sessionStorage.setItem("gotoday:admin",s)}catch{}setList(d.pending);
  const q=await fetch("/api/admin/quarantine",{headers:{authorization:`Bearer ${s}`},cache:"no-store"}).then(r=>r.json()).catch(()=>({}));
  if(q.ok){setHeld(q.held);setFlagged(q.flagged);setHeldErr("")}else setHeldErr("Couldn't load held and flagged listings.");
  const rep=await fetch("/api/admin/reports",{headers:{authorization:`Bearer ${s}`},cache:"no-store"}).then(r=>r.json()).catch(()=>({}));
  if(rep.ok){setReports(rep.reports);setReportsErr("")}else setReportsErr("Couldn't load reports.");
  const pl=await fetch("/api/admin/places",{headers:{authorization:`Bearer ${s}`},cache:"no-store"}).then(r=>r.json()).catch(()=>({}));
  if(pl.ok){setPlaces(pl.places);setPlacesErr("")}else setPlacesErr("Couldn't load places.");}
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
     <div className="ctaRow"><button className="btn ghost" onClick={()=>decideQ(q.id,true)}>Clear flag</button></div></li>)}</ul>)}</>}
    <h2 style={{marginTop:28}}>Places</h2>
    <p className="muted">Places to go — corrections and overrides, not a per-place gate: the pipeline publishes places by itself, and a place only shows to visitors once a real photo is stored. A blocked photo source flags the place here; it never drops it.</p>
    {placesErr?<p className="muted">{placesErr}</p>:places===null?<p className="muted">Loading…</p>:places.length===0?<p>No places yet.</p>
    :<ul className="review">{places.map(p=><li key={p.slug}><b>{p.name}</b><span>{p.town} · {p.category} · {p.status}{p.untilDate?` · until ${p.untilDate}`:""}</span>
     <span className="muted">Photo: {p.photoStatus||(p.imageUrl?"stored":"none")}{p.photoCredit?` · ${p.photoCredit}`:""}</span>
     {p.verifyNote?<span className="muted">Check: {p.verifyNote}</span>:null}
     <div className="ctaRow"><button className="btn ghost" onClick={()=>pickPlace(p.slug)}>Edit</button><a className="btn ghost" href={`/places/${p.slug}`} target="_blank" rel="noreferrer">View</a>{p.verifyNote?<button className="btn ghost" onClick={()=>clearPlaceFlag(p.slug)}>Clear flag</button>:null}</div></li>)}</ul>}
    <div className="ef">
     <label className="efField">Place<select value={place.slug} onChange={e=>pickPlace(e.target.value)}><option value="">New place…</option>{(places||[]).map(p=><option key={p.slug} value={p.slug}>{p.name}</option>)}</select></label>
     <label className="efField">Slug<input value={place.slug} onChange={e=>setPlace({...place,slug:e.target.value})} placeholder="tinez-farms"/></label>
     <label className="efField">Name<input value={place.name} onChange={e=>setPlace({...place,name:e.target.value})} placeholder="Tinez Farms"/></label>
     <label className="efField">Town<input value={place.town} onChange={e=>setPlace({...place,town:e.target.value})} placeholder="Miami, FL"/></label>
     <label className="efField">Category<select value={place.category} onChange={e=>setPlace({...place,category:e.target.value})}>{PLACE_CATEGORIES.map(c=><option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
     <label className="efField">Address<input value={place.address} onChange={e=>setPlace({...place,address:e.target.value})} placeholder="16405 SW 177th Ave, Miami, FL 33187"/></label>
     <label className="efField">Latitude<input value={place.latitude} onChange={e=>setPlace({...place,latitude:e.target.value})} placeholder="25.613937"/></label>
     <label className="efField">Longitude<input value={place.longitude} onChange={e=>setPlace({...place,longitude:e.target.value})} placeholder="-80.4766847"/></label>
     <label className="efField">Website<input value={place.website} onChange={e=>setPlace({...place,website:e.target.value})} placeholder="https://www.tinezfarms.com/"/></label>
     <label className="efField">Summary line<input value={place.summaryLine} onChange={e=>setPlace({...place,summaryLine:e.target.value})} placeholder="Tue–Sun 10 AM–5 PM · from $13"/></label>
     <label className="efField">Official hours link<input value={place.hoursUrl} onChange={e=>setPlace({...place,hoursUrl:e.target.value})} placeholder="https://www.tinezfarms.com/"/></label>
     <label className="efField">Setting<select value={place.setting} onChange={e=>setPlace({...place,setting:e.target.value})}><option value="">Unknown</option><option value="indoor">Indoor</option><option value="outdoor">Outdoor</option><option value="both">Both</option></select></label>
     <label><input type="checkbox" checked={place.paid} onChange={e=>setPlace({...place,paid:e.target.checked})}/> Paid admission</label>
     <label className="efField">Description<input value={place.description} onChange={e=>setPlace({...place,description:e.target.value})}/></label>
     <label className="efField">Good to know<input value={place.goodToKnow} onChange={e=>setPlace({...place,goodToKnow:e.target.value})}/></label>
     <label className="efField">Photo URL<input value={place.photoUrl} onChange={e=>setPlace({...place,photoUrl:e.target.value})} placeholder="https://…/photo.jpg"/></label>
     <label className="efField">Photo credit<input value={place.photoCredit} onChange={e=>setPlace({...place,photoCredit:e.target.value})} placeholder="Tinez Farms"/></label>
     <label className="efField">Photo source<select value={place.photoSource} onChange={e=>setPlace({...place,photoSource:e.target.value})}><option value="">Unknown</option><option value="own-site">Place's own site</option><option value="commons">Wikimedia Commons</option><option value="guide">Guide</option><option value="video">Video frame</option></select></label>
     <label className="efField">Status<select value={place.status} onChange={e=>setPlace({...place,status:e.target.value})}><option value="published">Published</option><option value="draft">Draft</option></select></label>
     <label className="efField">Until date<input type="date" value={place.untilDate} onChange={e=>setPlace({...place,untilDate:e.target.value})}/></label>
     <label className="efField">Venue match<input value={place.venueMatch} onChange={e=>setPlace({...place,venueMatch:e.target.value})} placeholder="tinez farms"/></label>
     <label className="efField">Last checked<input type="date" value={place.lastChecked} onChange={e=>setPlace({...place,lastChecked:e.target.value})}/></label>
     <div className="ctaRow"><button className="btn primary" onClick={savePlace}>Save place</button><button className="btn ghost" onClick={testPlacePhoto}>Test photo</button><button className="btn ghost" onClick={reverifyPlace}>Re-verify photo</button></div>{placeMsg&&<p className="muted">{placeMsg}</p>}
    </div></>}
  </div></article></div></main>;
}
