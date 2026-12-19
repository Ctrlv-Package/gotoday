"use client";
import type {ReactNode} from "react";
import {useT} from "./Lang";
import TrustRow from "./TrustRow";
import {costLabel,cardBadges} from "../../lib/facets";
import {imageSrcSet,imageVariantUrl,CARD_IMAGE_WIDTHS,CARD_IMAGE_SIZES} from "../../lib/imageUrls";
import {artFor,fitPic,fmt,ageLabel,type EventItem} from "./homeShared";

/** The one event card: the exact markup search results use, shared with My GoToday
 *  so a saved or created event looks exactly like the event in search. The only
 *  differences are the action row (passed in by the caller) and an optional status
 *  badge on the photo (for events you created). */
export type CardEvent=EventItem&{saves?:number;moreDates?:string[];worthGoing?:boolean;loves?:number;lovedBefore?:number;follows?:number;backupImage?:string};

export default function EventCard({e,href,statusBadge,cancelled,extra,actions,showSaves}:{
 e:CardEvent;href:string;statusBadge?:string;cancelled?:boolean;extra?:ReactNode;actions?:ReactNode;showSaves?:boolean;
}){
 const {t,locale}=useT();
 return <article className={`card${cancelled?" cancelled":""}`}>
  <a className={e.image?"pic":"pic noimg"} style={e.image?undefined:{background:artFor(e).bg}} href={href} aria-hidden tabIndex={-1}>
   {e.image?<><img className="picBlur" src={imageVariantUrl(e.image,400)??e.image} alt="" loading="lazy" referrerPolicy="no-referrer"/>
    <img className="picMain" src={e.image} srcSet={imageSrcSet(e.image,CARD_IMAGE_WIDTHS)} sizes={CARD_IMAGE_SIZES} alt="" loading="lazy" referrerPolicy="no-referrer" onLoad={x=>fitPic(x.currentTarget)} onError={x=>{const a=x.currentTarget.parentElement as HTMLElement;const b=(e as any).backupImage as string|undefined;if(b&&!x.currentTarget.src.endsWith(b)){a.querySelectorAll("img").forEach(i=>{i.removeAttribute("srcset");i.removeAttribute("sizes");i.src=b});return}a.classList.add("noimg");a.style.background=artFor(e).bg;a.querySelectorAll("img").forEach(i=>i.remove());const n=a.querySelector("span") as HTMLElement|null;if(n)n.style.display="flex"}}/></>:null}
   <span style={e.image?{display:"none"}:undefined}><i>{artFor(e).icon}</i></span>
   {(()=>{const c=costLabel(!!e.isFree,(e.facets||[]) as any);return <em className={`freeBadge${c==="Paid"?" paid":""}`}>{t(c)}</em>})()}
   {statusBadge&&<em className="statusBadge">{statusBadge}</em>}
  </a>
  <div className="cardBody">
   <h3><a href={href}>{e.title}</a></h3>
   <div className="meta">🗓 {fmt(e.date,e.time,t,locale)}{e.live&&<b className="liveNow"> · {t("Happening now")}</b>}{showSaves&&e.saves&&e.saves>0&&<span className="moreDates"> · ❤️ {e.saves===1?t("1 save"):t("{n} saves",{n:String(e.saves)})}</span>}{e.moreDates&&e.moreDates.length>0&&<span className="moreDates"> · {e.moreDates.length===1?t("+1 more day"):t("+{n} more days",{n:String(e.moreDates.length)})}</span>}</div>
   <div className="meta locLine"><span className="locV" title={e.venue||e.city}>📍 {e.venue||e.city}</span><span className="locD">{typeof e.distanceMiles==="number"?`\u00a0· ${e.distanceMiles.toFixed(1)} mi`:""}{e.moreLocations?<b title={(e.otherVenues||[]).join(", ")}>{`\u00a0· `+t("+{n} more",{n:e.moreLocations})}</b>:null}</span></div>
   {extra}
   {/* Favorites already shows the save count in the line above; the trust row skips it there. */}
   <TrustRow worthGoing={!!e.worthGoing} loves={e.loves||0} lovedBefore={e.lovedBefore||0} saves={showSaves?0:(e.saves||0)} follows={e.follows||0}/>
   {e.desc&&<p className="desc">{e.desc}</p>}
   {(e.tags||[]).includes("Drop-in")?<div className="hint ok">✓ {t("Drop-in, no registration")}</div>:e.registration&&e.source!=="Ticketmaster"?<div className="hint">{e.registration.split(" · ").map(x=>t(x)).join(" · ")}</div>:null}
   <div className="tags">{cardBadges({isFree:!!e.isFree,facets:(e.facets||[]) as any,ages:ageLabel(e,t)||undefined,category:e.category}).map(b=><span key={b.label} className={b.cls||undefined}>{t(b.label)}</span>)}</div>
   {actions&&<div className="actions">{actions}</div>}
  </div>
 </article>;
}
