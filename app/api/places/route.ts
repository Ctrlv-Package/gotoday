// Places: name search AND the nearest list, both ordered by proximity.
//  - ?q=… — a place matches by name; the home page's Events/Places tabs show
//    these on the Places tab, never interleaved with the dated results.
//  - no q — the nearest places, capped, for the home page's "Places to go"
//    section below the hero.
// Visitor location, in order: precise lat/lng when the page has them, else the
// ZIP the person searched (resolved the same way /api/events resolves it), else
// the edge's approximate location, else the site's default (Sunrise) — the same
// order the /places browse uses, so the two agree.
import {NextRequest,NextResponse} from "next/server";
import {listAttractions,searchAttractions,milesToPlace,sortPlacesByDistance,visitorFromHeaders,DEFAULT_VISITOR} from "../../../lib/attractions";
import {zipCoords} from "../../../lib/zipLookup";
export const dynamic="force-dynamic";
type CardPlace={slug:string;name:string;town:string;category:string;paid:boolean;priceText:string|null;imageUrl:string|null;miles:number|null};
const toCard=(a:{slug:string;name:string;town:string;category:string;paid:boolean;priceText:string|null;imageUrl:string|null;miles:number|null}):CardPlace=>({slug:a.slug,name:a.name,town:a.town,category:a.category,paid:a.paid,priceText:a.priceText,imageUrl:a.imageUrl,miles:a.miles});
const CACHE={headers:{"cache-control":"public, s-maxage=300, stale-while-revalidate=900"}};
export async function GET(req:NextRequest){
 const p=req.nextUrl.searchParams,q=(p.get("q")||"").trim();
 const lat=Number(p.get("lat")),lng=Number(p.get("lng"));
 let visitor:{lat:number;lng:number}|null=Number.isFinite(lat)&&Number.isFinite(lng)?{lat,lng}:null;
 if(!visitor){
  const zip=(p.get("zip")||"").trim();
  if(/^\d{5}$/.test(zip)){const z=await zipCoords(zip).catch(()=>null);if(z&&z.ok)visitor={lat:z.coords[0],lng:z.coords[1]};}
 }
 if(!visitor)visitor=visitorFromHeaders(req.headers)??DEFAULT_VISITOR;
 if(q.length<2){
  // No query: the nearest places, capped so the home section stays compact above the feed.
  const all=await listAttractions().catch(()=>[]);
  const places=sortPlacesByDistance(all.map(a=>({...a,miles:milesToPlace(a,visitor)}))).slice(0,4);
  return NextResponse.json({places:places.map(toCard)},CACHE);
 }
 const found=await searchAttractions(q).catch(()=>[]);
 const places=sortPlacesByDistance(found.map(a=>({...a,miles:milesToPlace(a,visitor)})));
 return NextResponse.json({places:places.map(toCard)},CACHE);
}
