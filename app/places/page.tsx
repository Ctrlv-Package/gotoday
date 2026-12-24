import Link from "next/link";
import {headers} from "next/headers";
import type {Metadata} from "next";
import SiteHeader from "../components/SiteHeader";
import PlaceCard from "../components/PlaceCard";
import {getLang} from "../../lib/lang-server";
import {tFor} from "../../lib/i18n";
import {listAttractions,PLACE_CATEGORIES,categoryLabel,sortPlacesByDistance,milesToPlace,visitorFromHeaders,DEFAULT_VISITOR} from "../../lib/attractions";
export const dynamic="force-dynamic";

// "Places to go": the browse. The same one-scroll feed pattern as events, ordered by
// proximity (nearest first, Pedro Dec 24 — "same like events but by proximity"), with
// category chips as filters, not tabs. Places never appear in the dated feed; this
// page is the browse lane, and each card links to the place's own page.
export async function generateMetadata():Promise<Metadata>{
 return{title:"Places to go · GoToday",
  description:"Places to go any day in South Florida — farms, gardens, museums, zoos and more, nearest first.",
  alternates:{canonical:"/places"},
  openGraph:{title:"Places to go · GoToday",description:"Farms, gardens, museums, zoos and more — nearest first.",siteName:"GoToday",type:"website"}};
}

export default async function PlacesPage({searchParams}:{searchParams:Promise<{category?:string}>}){
 const {category}=await searchParams;
 const lang=await getLang(),t=tFor(lang);
 // Proximity: the visitor's approximate location from the edge (the same source the
 // place page and /api/geo use); the site's default location (Sunrise) when unknown,
 // so the browse still orders nearest-first instead of falling back to alphabetical.
 const h=await headers();
 const visitor=visitorFromHeaders(h)??DEFAULT_VISITOR;
 const all=await listAttractions().catch(()=>[]);
 const sorted=sortPlacesByDistance(all.map(a=>({...a,miles:milesToPlace(a,visitor)})));
 const cat=(category||"").toLowerCase();
 const active=PLACE_CATEGORIES.some(c=>c.key===cat)?cat:"";
 const shown=active?sorted.filter(a=>a.category===active):sorted;
 const chip=(key:string,label:string,href:string)=>(
  <Link key={key||"all"} href={href} className={(!active&&!key)||active===key?"active":""}>{label}</Link>);
 return <main className="detail"><SiteHeader/>
  <div className="detailWrap">
   <h1 style={{marginTop:24}}>{t("Places to go")}</h1>
   <p>{t("Places to go any day — farms, gardens, museums, zoos and more, nearest first.")}</p>
   <div className="chips" style={{margin:"14px 0 20px"}}>
    {chip("",t("All"),"/places")}
    {PLACE_CATEGORIES.map(c=>chip(c.key,t(categoryLabel(c.key)),`/places?category=${c.key}`))}
   </div>
   {shown.length===0
    ?<p>{t("No places in this category yet — check back as more places are added.")}</p>
    :<><p className="muted">{shown.length===1?t("1 place"):t("{n} places",{n:shown.length})}</p>
    <div className="grid">{shown.map(p=><PlaceCard key={p.slug} p={p}/>)}</div></>}
   <p style={{margin:"24px 0 48px"}}><Link href="/">← {t("GoToday home")}</Link></p>
  </div>
 </main>;
}
