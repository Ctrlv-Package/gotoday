"use client";
import Link from "next/link";
import {useT} from "./Lang";
import {admissionLabel,categoryLabel,distanceText,placeShareText,placeSharePath} from "../../lib/attractionsPure";
import ShareButton from "./ShareButton";
import {trackEvent} from "../../lib/analytics";

const SITE=process.env.NEXT_PUBLIC_SITE_URL||"https://www.mygotoday.com";

export type PlaceCardPlace={slug:string;name:string;town:string;category:string;paid:boolean;freeAssumed?:boolean;summaryLine:string|null;imageUrl:string|null;miles?:number|null};

/** The one place card: the same shape as an event card — photo, name, where and how
 *  far, admission. Used by the /places browse, the search Places group and the
 *  city-page "Places to go in <Town>" section: one card, used everywhere. */
// `origin` is the query string ("zip=33130" or "lat=..&lng=..") the place links
// carry, so the detail page measures from the same origin as the search that
// led here instead of falling back to the edge on its own.
export default function PlaceCard({p,origin}:{p:PlaceCardPlace;origin?:string}){
 const {t}=useT();
 const href=origin?`/places/${p.slug}?${origin}`:`/places/${p.slug}`;
 const track=()=>trackEvent("place_click",{place_slug:p.slug,place_town:p.town});
 return <article className="card">
  <Link className={p.imageUrl?"pic whole":"pic noimg"} href={href} aria-hidden tabIndex={-1} onClick={track}>
   {p.imageUrl?<><img className="picBlur" src={p.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer"/>
    <img className="picMain" src={p.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer"/></>
   :<span><i>📍</i></span>}
   <em className={`freeBadge${p.paid?" paid":""}`}>{t(p.paid?"Paid":"Free")}</em>
  </Link>
  <div className="cardBody">
   <h3><Link href={href} onClick={track}>{p.name}</Link></h3>
   <div className="meta">📍 {p.town}{p.miles!=null?` · ${distanceText(p.miles)} ${t("away")}`:""}</div>
   <div className="meta">{t(categoryLabel(p.category))} · {admissionLabel(p)}</div>
   {p.freeAssumed&&!p.paid&&<div className="hint">⚠️ {t("Free — price not confirmed")}</div>}
   <div className="actions"><Link className="primary" href={href} onClick={track}>{t("View place")}</Link><ShareButton title={p.name} text={placeShareText(p.name,undefined,p.town)} url={`${SITE}${placeSharePath(p.slug)}`}/></div>
  </div>
 </article>;
}

