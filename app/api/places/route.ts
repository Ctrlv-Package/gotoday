// Places search: a place matches by name and appears in its own labeled "Places"
// group below the dated results on the home page — never interleaved with events.
import {NextRequest,NextResponse} from "next/server";
import {searchAttractions,milesToPlace} from "../../../lib/attractions";
export const dynamic="force-dynamic";
export async function GET(req:NextRequest){
 const p=req.nextUrl.searchParams,q=(p.get("q")||"").trim();
 if(q.length<2)return NextResponse.json({places:[]});
 const lat=Number(p.get("lat")),lng=Number(p.get("lng"));
 const visitor=Number.isFinite(lat)&&Number.isFinite(lng)?{lat,lng}:null;
 const places=await searchAttractions(q).catch(()=>[]);
 return NextResponse.json({places:places.map(a=>({slug:a.slug,name:a.name,town:a.town,category:a.category,
  paid:a.paid,priceText:a.priceText,imageUrl:a.imageUrl,miles:milesToPlace(a,visitor)}))},
  {headers:{"cache-control":"public, s-maxage=300, stale-while-revalidate=900"}});
}
