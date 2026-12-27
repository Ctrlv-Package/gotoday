import Link from "next/link";
import {headers} from "next/headers";
import type {Metadata} from "next";
import SiteHeader from "../components/SiteHeader";
import PlaceCard from "../components/PlaceCard";
import {getLang} from "../../lib/lang-server";
import {tFor} from "../../lib/i18n";
import {listAttractions,PLACE_CATEGORIES,categoryLabel,sortPlacesByDistance,milesToPlace,visitorFromOrigin,originQuery,nearestTown,DEFAULT_PLACE_RADIUS_MI} from "../../lib/attractions";
export const dynamic="force-dynamic";

// "Places to go": the browse. The same one-scroll feed pattern as events, ordered by
// proximity (nearest first, Pedro Dec 24 — "same like events but by proximity"), with
// category chips as filters, not tabs. Places never appear in the dated feed; this
// page is the browse lane, and each card links to the place's own page.
export async function generateMetadata():Promise<Metadata>{
 return{title:"Places to go · GoToday",
  description:"Places to go any day — farms, gardens, museums, zoos and more, nearest first.",
  alternates:{canonical:"/places"},
  openGraph:{title:"Places to go · GoToday",description:"Farms, gardens, museums, zoos and more — nearest first.",siteName:"GoToday",type:"website"}};
}

export default async function PlacesPage({searchParams}:{searchParams:Promise<{category?:string;radius?:string;zip?:string;lat?:string;lng?:string}>}){
 const {category,radius:radiusParam,zip,lat,lng}=await searchParams;
 const lang=await getLang(),t=tFor(lang);
 // Proximity: the SAME origin the Events list uses — precise lat/lng when the
 // link carries them, else the searched ZIP, else the edge, else Sunrise
 // (visitorFromOrigin). The browse used to read only the edge/default, so a ZIP
 // searched on the home page was ignored here and Tinez read 39.0 mi from the
 // IP location while Events read ~20 mi from 33130.
 const h=await headers();
 const visitor=await visitorFromOrigin({lat,lng,zip},h);
 // The origin, carried on the chips and the cards so the place page measures
 // from this same origin instead of falling back to the edge on its own.
 const originQs=originQuery({lat:visitor.lat,lng:visitor.lng});
 // The area this browse is about (Phase 0): the nearest town to the visitor, so
 // the copy names the area instead of hard-coding "South Florida" — a visitor in
 // New York reads "near New York, NY", not a Florida page.
 const area=nearestTown(visitor.lat,visitor.lng);
 // Distance filter (Phase 0): only places within the set distance, default 25 mi.
 // A place with no distance on file stays visible (fail-open, like the filters);
 // outside the distance the page says so honestly instead of showing far places.
 const radiusRaw=Number(radiusParam),radius=Number.isFinite(radiusRaw)&&radiusRaw>0?radiusRaw:DEFAULT_PLACE_RADIUS_MI;
 const all=await listAttractions().catch(()=>[]);
 const sorted=sortPlacesByDistance(all.map(a=>({...a,miles:milesToPlace(a,visitor)})));
 const within=sorted.filter(a=>a.miles==null||a.miles<=radius);
 const cat=(category||"").toLowerCase();
 const active=PLACE_CATEGORIES.some(c=>c.key===cat)?cat:"";
 const shown=active?within.filter(a=>a.category===active):within;
 const withOrigin=(extra:string)=>{const parts=[extra,originQs,`radius=${radius}`].filter(Boolean);return parts.length?`?${parts.join("&")}`:"";};
 const chip=(key:string,label:string,href:string)=>(
  <Link key={key||"all"} href={href} className={(!active&&!key)||active===key?"active":""}>{label}</Link>);
 return <main className="detail"><SiteHeader/>
  <div className="detailWrap">
   <h1 style={{marginTop:24}}>{t("Places to go")}</h1>
   <p>{t("Places to go any day near {place} — farms, gardens, museums, zoos and more, nearest first.",{place:area})}</p>
   <div className="chips" style={{margin:"14px 0 20px"}}>
    {chip("",t("All"),`/places${withOrigin("")}`)}
    {PLACE_CATEGORIES.map(c=>chip(c.key,t(categoryLabel(c.key)),`/places${withOrigin(`category=${c.key}`)}`))}
   </div>
   {shown.length===0
    ?<p>{t(active?"No places in this category yet — check back as more places are added.":"No places near you yet.")}</p>
    :<><p className="muted">{shown.length===1?t("1 place"):t("{n} places",{n:shown.length})}</p>
    <div className="grid">{shown.map(p=><PlaceCard key={p.slug} p={p} origin={originQs||undefined}/>)}</div></>}
   <p style={{margin:"24px 0 48px"}}><Link href="/">← {t("GoToday home")}</Link></p>
  </div>
 </main>;
}
