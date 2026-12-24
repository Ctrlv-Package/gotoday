// Places search for the home page's Events/Places tabs — the same search through
// the place lane, fully integrated with the filters below the tabs (full
// integration, Dec 24): distance, admission, category, and open-on-those-days /
// open-in-that-time via the place's hours. A place matches by name when a keyword
// is given; with no keyword it is the nearby places, nearest first — so the Places
// tab works after any search (ZIP, location, or keyword), not only a typed one.
// Visitor location, in order: precise lat/lng when the page has them, else the
// ZIP the person searched (resolved the same way /api/events resolves it), else
// the edge's approximate location, else the site's default (Sunrise) — the same
// order the /places browse uses, so the two agree.
import {NextRequest,NextResponse} from "next/server";
import {searchAttractions,listAttractions,milesToPlace,sortPlacesByDistance,placeMatchesFilters,visitorFromHeaders,DEFAULT_VISITOR} from "../../../lib/attractions";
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
 // Filters — `radius` reuses the /api/events param name; the rest are place-only
 // (the events equivalents are client-side there): paid=free|paid,
 // cat=farm,garden,... (comma list), days=YYYY-MM-DD,YYYY-MM-DD (open on any of
 // them), time=morning|afternoon|evening (open during that bucket on any of them),
 // setting=indoor|outdoor (the More-filters Setting; unknown setting never hides).
 const radiusRaw=Number(p.get("radius")),radius=Number.isFinite(radiusRaw)?radiusRaw:null;
 const paid=(p.get("paid")||"").toLowerCase();
 const cats=(p.get("cat")||"").split(",").map(s=>s.trim().toLowerCase()).filter(Boolean);
 const days=(p.get("days")||"").split(",").map(s=>s.trim()).filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d));
 const time=(p.get("time")||"").toLowerCase();
 const setting=(p.get("setting")||"").toLowerCase();
 const found=q.length>=2?await searchAttractions(q).catch(()=>[]):await listAttractions().catch(()=>[]);
 const places=sortPlacesByDistance(found.map(a=>({...a,miles:milesToPlace(a,visitor)})))
  .filter(a=>placeMatchesFilters(a,{radius,paid,cats,days,time,setting}));
 return NextResponse.json({places:places.map(toCard)},CACHE);
}
