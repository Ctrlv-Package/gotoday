"use client";
import type {ReactNode} from "react";
import {useT} from "./Lang";
import TrustRow from "./TrustRow";
import {costLabel,cardBadges} from "../../lib/facets";
import {VOTE_TAGS,verdictWord} from "../../lib/votes";
import {imageSrcSet,imageVariantUrl,CARD_IMAGE_WIDTHS,CARD_IMAGE_SIZES} from "../../lib/imageUrls";
import {artFor,fitPic,fmt,ageLabel,type EventItem} from "./homeShared";

/** The one event card: the exact markup search results use, shared with My GoToday
 *  so a saved or created event looks exactly like the event in search. The only
 *  differences are the action row (passed in by the caller), an optional status
 *  badge on the photo (for events you created), and — for a followed series with no
 *  next date yet — no cost badge and no link (hideCost, href omitted). A card with
 *  no photo at all gets a text note instead of the pin tile, only when the caller
 *  passes photoNote (other cards keep their icon tile) — and a photo that fails to
 *  load falls back to that note too, never the icon tile.
 *  On My GoToday a card can expand in place (onToggle): the photo and body become
 *  the toggle — keyboard-reachable, aria-expanded — while the action row stays
 *  outside it, so Save / Share / Manage keep working, and the expanded detail
 *  renders inside the card below the actions. Without onToggle the markup is
 *  exactly as before. */
export type CardEvent=EventItem&{saves?:number;moreDates?:string[];worthGoing?:boolean;loves?:number;lovedBefore?:number;follows?:number;backupImage?:string;voteVerdict?:{pct:number;total:number;tags:string[];lastTime?:boolean}|null};

export default function EventCard({e,href,statusBadge,cancelled,extra,actions,showSaves,hideCost,photoNote,expanded,onToggle,toggleLabel,expandedDetail}:{
 e:CardEvent;href?:string;statusBadge?:string;cancelled?:boolean;extra?:ReactNode;actions?:ReactNode;showSaves?:boolean;hideCost?:boolean;photoNote?:string;
 expanded?:boolean;onToggle?:()=>void;toggleLabel?:string;expandedDetail?:ReactNode;
}){
 const {t,locale}=useT();
 // A card with no destination (a followed series whose next date isn't announced yet):
 // same shape, but the photo and title are not links.
 // An expandable card never navigates: even with an href, the photo and title are
 // plain (the "View details" action is the way to the full page).
 const expandable=!!onToggle;
 const pic=<>
  {e.image?<><img className="picBlur" src={imageVariantUrl(e.image,400)??e.image} alt="" loading="lazy" referrerPolicy="no-referrer"/>
   <img className="picMain" src={e.image} srcSet={imageSrcSet(e.image,CARD_IMAGE_WIDTHS)} sizes={CARD_IMAGE_SIZES} alt="" loading="lazy" referrerPolicy="no-referrer" onLoad={x=>fitPic(x.currentTarget)} onError={x=>{const a=x.currentTarget.parentElement as HTMLElement;const b=(e as any).backupImage as string|undefined;if(b&&!x.currentTarget.src.endsWith(b)){a.querySelectorAll("img").forEach(i=>{i.removeAttribute("srcset");i.removeAttribute("sizes");i.src=b});return}a.classList.add("noimg");a.style.background=artFor(e).bg;a.querySelectorAll("img").forEach(i=>i.remove());const n=a.querySelector("span") as HTMLElement|null;if(n)n.style.display="flex"}}/></>:null}
  {e.image?(photoNote?<span className="noPhotoNote" style={{display:"none"}}>{photoNote}</span>:<span style={{display:"none"}}><i>{artFor(e).icon}</i></span>)
   :photoNote?<span className="noPhotoNote">{photoNote}</span>
   :<span><i>{artFor(e).icon}</i></span>}
  {!hideCost&&(()=>{const c=costLabel(!!e.isFree,(e.facets||[]) as any);return <em className={`freeBadge${c==="Paid"?" paid":""}`}>{t(c)}</em>})()}
  {statusBadge&&<em className="statusBadge">{statusBadge}</em>}
  {/* A library substitute photo says so on the card, the same wording as the detail
   *  page — a real stored photo never carries the caption. */}
  {e.stockImage&&e.image&&<span className="stockNote">{t("Illustrative photo")}</span>}
 </>;
 const body=<>
  <h3>{href&&!expandable?<a href={href}>{e.title}</a>:e.title}</h3>
  {/* The live "worth it" verdict (lib/votes.ts): the server only sends it once the
   *  verdict is public (3+ votes), so below that line the card shows nothing at
   *  all — no placeholder, and nothing while voting is merely open. */}
  {e.voteVerdict&&(e.voteVerdict.lastTime
   ?<div className="cardVote lastTime">{t("Last time: {pct}% said worth it",{pct:e.voteVerdict.pct})}</div>
   :(()=>{const w=verdictWord(e.voteVerdict!.pct);return <div className="cardVote">{w.emoji} {t(w.label)}{e.voteVerdict!.tags.length>0&&<span className="liveTagWords"> · {e.voteVerdict!.tags.map(k=>{const x=VOTE_TAGS.find(v=>v.key===k);return x?t(x.label):""}).filter(Boolean).join(" · ")}</span>}</div>})())}
  <div className="meta">🗓 {fmt(e.date,e.time,t,locale)}{e.live&&<b className="liveNow"> · {t("Happening now")}</b>}{showSaves&&e.saves&&e.saves>0&&<span className="moreDates"> · ❤️ {e.saves===1?t("1 save"):t("{n} saves",{n:String(e.saves)})}</span>}{e.moreDates&&e.moreDates.length>0&&<span className="moreDates"> · {e.moreDates.length===1?t("+1 more day"):t("+{n} more days",{n:String(e.moreDates.length)})}</span>}</div>
  <div className="meta locLine"><span className="locV" title={e.venue||e.city}>📍 {e.venue||e.city}</span><span className="locD">{typeof e.distanceMiles==="number"?`\u00a0· ${e.distanceMiles.toFixed(1)} mi`:""}{e.moreLocations?<b title={(e.otherVenues||[]).join(", ")}>{`\u00a0· `+t("+{n} more",{n:e.moreLocations})}</b>:null}</span></div>
  {extra}
  {/* Favorites already shows the save count in the line above; the trust row skips it there. */}
  <TrustRow worthGoing={!!e.worthGoing} loves={e.loves||0} lovedBefore={e.lovedBefore||0} saves={showSaves?0:(e.saves||0)} follows={e.follows||0}/>
  {e.desc&&<p className="desc">{e.desc}</p>}
  {(e.tags||[]).includes("Drop-in")?<div className="hint ok">✓ {t("Drop-in, no registration")}</div>:e.registration&&e.source!=="Ticketmaster"?<div className="hint">{e.registration.split(" · ").map(x=>t(x)).join(" · ")}</div>:null}
  {e.freeAssumed&&e.isFree&&<div className="hint">⚠️ {t("Free — price not confirmed")}</div>}
  <div className="tags">{cardBadges({isFree:!!e.isFree,facets:(e.facets||[]) as any,ages:ageLabel(e,t)||undefined,category:e.category}).map(b=><span key={b.label} className={b.cls||undefined}>{t(b.label)}</span>)}</div>
 </>;
 if(!expandable)return <article className={`card${cancelled?" cancelled":""}`}>
  {href
   ?<a className={e.image?"pic":"pic noimg"} style={e.image?undefined:{background:artFor(e).bg}} href={href} aria-hidden tabIndex={-1}>{pic}</a>
   :<div className={e.image?"pic":"pic noimg"} style={e.image?undefined:{background:artFor(e).bg}} aria-hidden>{pic}</div>}
  <div className="cardBody">{body}
   {actions&&<div className="actions">{actions}</div>}
  </div>
 </article>;
 // The toggle holds only display content — no links or buttons inside it — so
 // tapping anywhere on the photo or body expands the card, and the action row
 // below it keeps its own taps.
 const kd=(ev:React.KeyboardEvent)=>{if(ev.key==="Enter"||ev.key===" "){ev.preventDefault();onToggle()}};
 return <article className={`card${cancelled?" cancelled":""}${expanded?" expanded":""}`}>
  <div className="expandToggle" role="button" tabIndex={0} aria-expanded={!!expanded} aria-label={toggleLabel} onClick={onToggle} onKeyDown={kd}>
   <div className={e.image?"pic":"pic noimg"} style={e.image?undefined:{background:artFor(e).bg}} aria-hidden>{pic}</div>
   <div className="cardBody">{body}</div>
  </div>
  {actions&&<div className="cardActions"><div className="actions">{actions}</div></div>}
  {expanded&&expandedDetail}
 </article>;
}
