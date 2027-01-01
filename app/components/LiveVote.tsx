"use client";
import {useState} from "react";
import {useRouter} from "next/navigation";
import {useT} from "./Lang";
import {trackEvent} from "../../lib/analytics";
import {VOTE_TAGS} from "../../lib/votes";

type PublicVerdict={total:number;up:number;down:number;pct:number};

/** The live "worth it" verdict (Pedro's design, Dec 31, 2026). While the event is on,
 *  people there get one question — worth it, or not — with two big buttons and
 *  optional one-tap tags. The public verdict line appears only once at least 3
 *  people have voted (the server withholds the counts below that: `verdict` is
 *  null), and after the event it stays as history. A returning event with no
 *  verdict of its own shows its last edition's ("Last time: …"). Guests see the
 *  verdict; the buttons take them to sign in first, like Save and Report.
 *  The verdict line is the always-visible part; the voting controls fold away
 *  behind the question itself (Pedro, Jan 1, 2027 — the chips read as labels
 *  sitting in the open), which expands on tap. Someone who already voted
 *  starts expanded, so their own vote and its highlight stay in view. */
export default function LiveVote({id,signedIn,phase,verdict,topTags,yourVote,lastTime}:{
 id:string;signedIn:boolean;phase:"before"|"live"|"after";
 verdict:PublicVerdict|null;topTags:string[];
 yourVote:{vote:number;tags:string[]}|null;
 lastTime:{pct:number;total:number}|null;
}){
 const {t}=useT();const router=useRouter();
 const [mine,setMine]=useState<number>(yourVote?.vote||0);
 const [tags,setTags]=useState<string[]>(yourVote?.tags||[]);
 const [verd,setVerd]=useState<PublicVerdict|null>(verdict);
 const [busy,setBusy]=useState(false),[note,setNote]=useState("");
 const [open,setOpen]=useState(!!yourVote);
 const signin=`/signin?next=${encodeURIComponent(`/events/${id}`)}&why=vote`;
 const cast=async(v:number,tg:string[])=>{
  setBusy(true);setNote("");
  try{
   const r=await fetch("/api/me/vote",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({id,vote:v,tags:tg})});
   if(r.status===401){router.push(signin);return}
   const d=await r.json().catch(()=>({}));
   if(!r.ok)throw new Error(d.error||"vote failed");
   setMine(v);setTags(tg);setVerd(d.verdict??null);trackEvent("live_vote");
  }catch{setNote(t("Couldn't update. Please try again."))}finally{setBusy(false)}
 };
 const toggleTag=(k:string)=>{
  const tg=tags.includes(k)?tags.filter(x=>x!==k):[...tags,k];
  if(mine!==0)cast(mine,tg);else setTags(tg);
 };
 if(phase==="before"&&!lastTime)return null;
 if(phase==="after"&&!verd&&!lastTime)return null;
 const tagLine=topTags.length>0?<span className="liveTagWords"> · {topTags.map(k=>{const x=VOTE_TAGS.find(v=>v.key===k);return x?t(x.label):""}).filter(Boolean).join(" · ")}</span>:null;
 return <div className="liveVote">
  {verd&&phase==="live"&&<p className="liveVerdict"><span className="liveDot" aria-hidden="true"/> <b>{t("Happening now")}</b> · {t("{up} of {total} there say worth it",{up:verd.up,total:verd.total})}{tagLine}</p>}
  {verd&&phase==="after"&&<p className="liveVerdict">{t("{pct}% said worth it · {total} votes",{pct:verd.pct,total:verd.total})}{tagLine}</p>}
  {!verd&&lastTime&&<p className="liveVerdict lastTime">{t("Last time: {pct}% said worth it",{pct:lastTime.pct})}</p>}
  {phase==="live"&&<div className="voteFold">
   <button type="button" className="voteHead" aria-expanded={open} onClick={()=>setOpen(o=>!o)}>
    <span>{t("There now? Is it worth it?")}</span>
    <span className={`voteChev${open?" open":""}`} aria-hidden="true">▾</span>
   </button>
   {open&&<div className="voteBody">
   {signedIn?<>
    <div className="voteBtns">
     <button type="button" className={`btn ghost voteBtn${mine===1?" on":""}`} aria-pressed={mine===1} disabled={busy} onClick={()=>cast(1,tags)}>👍 {t("Worth it")}</button>
     <button type="button" className={`btn ghost voteBtn${mine===-1?" on":""}`} aria-pressed={mine===-1} disabled={busy} onClick={()=>cast(-1,tags)}>👎 {t("Not worth it")}</button>
    </div>
    <div className="voteTags">
     {VOTE_TAGS.map(x=><button key={x.key} type="button" className={`voteTag${tags.includes(x.key)?" on":""}`} aria-pressed={tags.includes(x.key)} disabled={busy} onClick={()=>toggleTag(x.key)}>{t(x.label)}</button>)}
    </div>
    {note&&<p className="followNote" role="status">{note}</p>}
   </>:<>
    <div className="voteBtns">
     <a className="btn ghost voteBtn" href={signin}>👍 {t("Worth it")}</a>
     <a className="btn ghost voteBtn" href={signin}>👎 {t("Not worth it")}</a>
    </div>
    <div className="voteTags">
     {VOTE_TAGS.map(x=><a key={x.key} className="voteTag" href={signin}>{t(x.label)}</a>)}
    </div>
    <p className="followNote">{t("Sign in to cast your vote")}</p>
   </>}
   </div>}
  </div>}
 </div>;
}
