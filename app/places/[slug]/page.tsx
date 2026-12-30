import Link from "next/link";
import SiteHeader from "../../components/SiteHeader";
import BackToEvents from "../../components/BackToEvents";
import HeroImage from "../../components/HeroImage";
import PlaceUpcomingEvents from "../../components/PlaceUpcomingEvents";
import ShareButton from "../../events/[id]/ShareButton";
import {headers} from "next/headers";
import type {Metadata} from "next";
import {notFound} from "next/navigation";
import {getLang} from "../../../lib/lang-server";
import {tFor,LOCALE} from "../../../lib/i18n";
import {loadAttraction,categoryLabel,distanceText,fullAddress,milesToPlace,visitorFromOrigin,placeShareText} from "../../../lib/attractions";
import {fmtDate,fmtTime,isAllDay,directionsForPlace,displayCase} from "../../../lib/event-detail";
import {streetOnly} from "../../../lib/places";
export const dynamic="force-dynamic";

// One page per place ("Places to go"): the place itself, not a date. Same shape as the
// event page (one design, used everywhere) — hero photo, badges, facts, good-to-know,
// about, map, and the place's upcoming events from the feed. Places never appear in the
// dated feed; this page is the place's own lane.
export async function generateMetadata({params}:{params:Promise<{slug:string}>}):Promise<Metadata>{
 const {slug}=await params;const a=await loadAttraction(slug).catch(()=>null);
 if(!a)return{title:"Place · GoToday",robots:{index:false}};
 const description=`${a.name} in ${a.town}${a.summaryLine?` — ${a.summaryLine}`:""}.`;
 return{title:`${a.name} · Places to go · GoToday`,description,alternates:{canonical:`/places/${a.slug}`},
  openGraph:{title:`${a.name} · Places to go · GoToday`,description,siteName:"GoToday",type:"website",images:a.imageUrl?[{url:a.imageUrl}]:undefined},
  twitter:{card:a.imageUrl?"summary_large_image":"summary",title:a.name,description}};
}

export default async function PlacePage({params,searchParams}:{params:Promise<{slug:string}>;searchParams:Promise<{zip?:string;lat?:string;lng?:string}>}){
 const {slug}=await params;
 const {zip,lat,lng}=await searchParams;
 const lang=await getLang(),t=tFor(lang),loc=LOCALE[lang];
 const a=await loadAttraction(slug);
 if(!a)return <main className="detail"><div className="detailWrap"><Link href="/?fresh=1" className="detailLogo">Go<span>Today</span></Link><h1>{t("Place unavailable")}</h1><p>{t("This place may have been removed.")}</p><Link href="/">{t("Find something else to do →")}</Link></div></main>;
 // Distance: the SAME origin the Events list uses — lat/lng or the searched ZIP
 // carried on the link, else the edge, else Sunrise (visitorFromOrigin). The
 // page used to read only the edge, so a ZIP searched on the home page was
 // ignored here and Tinez read 39.0 mi from the IP location while Events read
 // ~20 mi from 33130. Off Vercel with no origin on the link, the fallback is
 // the site default, the same as the browse (it used to show no distance).
 const h=await headers();
 const visitor=await visitorFromOrigin({lat,lng,zip},h);
 const dist=distanceText(milesToPlace(a,visitor));
 const where=fullAddress(a.address,a.town);
 const street=a.address?streetOnly(a.address,a.town):"";
 const map=a.address?`https://maps.google.com/maps?q=${encodeURIComponent(where)}&z=15&output=embed`:null;
 const cat=categoryLabel(a.category);
 const paras=a.description.split(/\n+/).map(x=>x.trim()).filter(Boolean);
 const checked=a.lastChecked?new Intl.DateTimeFormat(loc,{timeZone:"America/New_York",month:"long",day:"numeric",year:"numeric"}).format(new Date(`${a.lastChecked}T12:00:00`)):null;
 return <main className="detail"><SiteHeader back={false} extra={<BackToEvents label={t("Back to places")} href="/places"/>}/><div className="detailWrap"><article className="detailCard placeCard">
  {a.imageUrl?<HeroImage src={a.imageUrl} stock={!!a.photoCredit} note={a.photoCredit?`Photo: ${a.photoCredit}`:""}/>:null}
  <div className="detailBody">
   <div className="badges"><span className="b place">{t("Place")}</span><span className={a.paid?"b paid":"b free"}>{a.paid?t("Paid"):t("Free")}</span></div>
   <h1>{a.name}</h1>
   <p className="muted">{[cat,a.town].filter(Boolean).join(" · ")}</p>
   <div className="facts">
    {a.summaryLine&&<div className="fact"><div className="k">{t("Hours & admission")}</div><div className="v">{a.summaryLine}</div>{a.hoursUrl&&<a className="inline" href={a.hoursUrl} target="_blank" rel="noreferrer">{t("See official hours & prices")} ↗</a>}</div>}
    <div className="fact"><div className="k">{t("Where")}</div><div className="v">{displayCase(street||a.town)}</div><div className="s">{a.town}{dist?` · ${dist} ${t("away")}`:""}</div><a className="inline" href={directionsForPlace(a.name,a.address,a.town)} target="_blank" rel="noreferrer">{t("Get directions")} ↗</a></div>
   </div>
   {a.freeAssumed&&!a.paid&&<div className="goodToKnow" role="note"><span className="gtkIcon" aria-hidden="true">⚠️</span><div><b>{t("Marked as free")}</b><p>{t("No price information was found. Please confirm with the organizer.")}</p></div></div>}
   {a.website&&a.website!==a.hoursUrl&&<div className="ctaRow"><a className="btn primary" href={a.website} target="_blank" rel="noreferrer">{t("Official website")} ↗</a></div>}
   <p className="disclaimer">{t("Hours and prices can change. GoToday doesn't run this place — please confirm the hours and admission with the place before you go.")}</p>
   <div className="ctaGrid"><ShareButton title={a.name} text={placeShareText(a.name,a.summaryLine,a.town)}/></div>
   {a.goodToKnow&&<div className="goodToKnow" role="note"><span className="gtkIcon" aria-hidden="true">⚠️</span><div><b>{t("Good to know")}</b><p>{a.goodToKnow}</p></div></div>}
   {paras.length>0&&<section className="about"><h2>{t("About this place")}</h2>{paras.map((p,i)=><p key={i}>{p}</p>)}</section>}
   {map&&<section className="mapBox"><h2>{t("Location")}</h2><p className="muted">{where}</p><iframe title={`${t("Map")}: ${a.name}`} src={map} loading="lazy" referrerPolicy="no-referrer-when-downgrade"/></section>}
   <section className="related"><h2>{t("Upcoming events here")}</h2>
    {a.events.length===0?<p className="muted">{t("No upcoming events listed here right now.")}</p>
    :<PlaceUpcomingEvents slug={a.slug} town={a.town} events={a.events.map(o=>({id:o.id,title:o.title,when:fmtDate(o.start,{weekday:"short",month:"short",day:"numeric"},o.timezone||undefined,loc)+(isAllDay(o.start,o.timezone||undefined)?"":" · "+fmtTime(o.start,o.timezone||undefined,loc))}))}/>}
   </section>
   <p className="sourceNote">{checked?`${t("Hours and prices verified")} ${checked}. `:null}{t("Details can change — check the official page before you go.")}</p>
  </div>
 </article></div></main>;
}

