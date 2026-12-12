// ZIP-code lookup (zippopotam.us) for /api/events, extracted so the failure modes are
// testable. Three outcomes, and the route must treat them differently:
//   {ok:true} — the ZIP exists; coords (and the place name for the "coming soon" note).
//   {ok:false,reason:"bad"} — the service says this ZIP doesn't exist (404, or not a
//     5-digit ZIP at all). The page says so and keeps the previous results.
//   {ok:false,reason:"unavailable"} — the service didn't answer (any other HTTP status,
//     a network error, or a timeout). This used to fall through silently to Sunrise FL
//     coordinates and show another area's events with no warning; the route now answers
//     with {zipLookupFailed:true} instead, so the page can say the lookup failed.
export type ZipLookup=
 |{ok:true;coords:[number,number];place?:string}
 |{ok:false;reason:"bad"|"unavailable"};
const zipPlace=new Map<string,string>();
/** ZIPs the lookup service says don't exist (as opposed to the service being unreachable). */
const badZips=new Set<string>();
export function zipPlaceName(zip:string){return zipPlace.get(zip)}
export function isBadZip(zip:string){return badZips.has(zip)}
export async function zipCoords(zip:string):Promise<ZipLookup>{
 if(!/^\d{5}$/.test(zip)){badZips.add(zip);return{ok:false,reason:"bad"}}
 try{
  const r=await fetch(`https://api.zippopotam.us/us/${zip}`,{next:{revalidate:2592000},signal:AbortSignal.timeout(8000)});
  if(r.status===404){badZips.add(zip);return{ok:false,reason:"bad"}}
  if(!r.ok)return{ok:false,reason:"unavailable"};
  const d=await r.json(),p=d?.places?.[0],la=Number(p?.latitude),lo=Number(p?.longitude);
  if(p?.["place name"])zipPlace.set(zip,`${p["place name"]}, ${p["state abbreviation"]||""}`.replace(/, $/,""));
  return Number.isFinite(la)&&Number.isFinite(lo)?{ok:true,coords:[la,lo]}:{ok:false,reason:"unavailable"};
 }catch{
  return{ok:false,reason:"unavailable"};
 }
}
