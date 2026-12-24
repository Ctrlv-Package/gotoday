"use client";
import Link from "next/link";
import {useT} from "./Lang";
import {admissionLabel,categoryLabel,distanceText} from "../../lib/attractionsPure";

export type PlaceCardPlace={slug:string;name:string;town:string;category:string;paid:boolean;priceText:string|null;imageUrl:string|null;miles?:number|null};

/** The one place card: the same shape as an event card — photo, name, where and how
 *  far, admission — with a Place badge instead of a date, so the two are never
 *  confused at a glance. Used by the /places browse, the search Places group and the
 *  city-page "Places to go in <Town>" section: one card, used everywhere. */
export default function PlaceCard({p}:{p:PlaceCardPlace}){
 const {t}=useT();
 return <article className="card">
  <Link className={p.imageUrl?"pic whole":"pic noimg"} href={`/places/${p.slug}`} aria-hidden tabIndex={-1}>
   {p.imageUrl?<><img className="picBlur" src={p.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer"/>
    <img className="picMain" src={p.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer"/></>
   :<span><i>📍</i></span>}
   <em className={`freeBadge${p.paid?" paid":""}`}>{t(p.paid?"Paid":"Free")}</em>
  </Link>
  <div className="cardBody">
   <h3><Link href={`/places/${p.slug}`}>{p.name}</Link></h3>
   <div className="meta">📍 {p.town}{p.miles!=null?` · ${distanceText(p.miles)} ${t("away")}`:""}</div>
   <div className="meta">{t(categoryLabel(p.category))} · {admissionLabel(p)}</div>
   <div className="tags"><span className="b place">{t("Place")}</span></div>
   <div className="actions"><Link className="primary" href={`/places/${p.slug}`}>{t("View place")}</Link></div>
  </div>
 </article>;
}
