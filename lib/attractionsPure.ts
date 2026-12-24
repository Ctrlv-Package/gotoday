// "Places to go" pure helpers — no database, no server-only imports — so the
// PlaceCard (a client component) can use them too. lib/attractions.ts re-exports
// everything here, so server code and tests keep importing from there.
import {milesBetween,CITY_COORDS} from "./cities";

/** A place's URL slug: lowercase letters, digits and single dashes only. */
export function isAttractionSlug(s:string){return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s)}
/** A venue name as a match key: lowercase, "&" -> "and", everything else non-alphanumeric
 *  -> a space, trimmed — the same normalization lib/venueAdmission.ts uses, so the seed's
 *  venue_match and the venues table's names compare the same way. */
export function normVenueName(name:string){
 return String(name||"").split(",")[0].toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9]+/g," ").trim();
}
/** The admission line a place page shows (Pedro, Dec 24): a verified price when there is
 *  one; "Price not listed" when the place is known to charge but no price was verified —
 *  never a guessed number, never a default to Free (a wrong "Free" on a place is the trust
 *  failure this feature must not make; the event Free-default exists only so events stay
 *  findable under the Free filter, and places have no such need). */
export function admissionLabel(a:{paid:boolean;priceText?:string|null}){
 if(!a.paid)return "Free";
 const p=(a.priceText||"").trim();
 return p||"Price not listed";
}
/** "12.4 mi" for a distance in miles; "" when there is no distance to show. */
export function distanceText(mi:number|null|undefined){
 return mi!=null&&Number.isFinite(mi)?`${mi.toFixed(1)} mi`:"";
}
/** A DB `date` column arrives from node-postgres as a JS `Date`, not a "YYYY-MM-DD"
 *  string — normalize at the boundary so `lastChecked` is always the string its
 *  type declares (a Date stringified into `new Date("...T12:00:00")` is Invalid). */
export function dateToYmd(v:unknown){
 if(v instanceof Date)return v.toISOString().slice(0,10);
 return v==null?null:String(v);
}

// ---- Browse (2B): categories, proximity ----
// The browse filters by category (farms, gardens, museums, zoos, water) — chips, not
// tabs — and orders by proximity, the same one-scroll feed pattern as events.
export const PLACE_CATEGORIES=[
 {key:"farm",label:"Farms"},
 {key:"garden",label:"Gardens"},
 {key:"museum",label:"Museums"},
 {key:"zoo",label:"Zoos"},
 {key:"water",label:"Water"},
] as const;
export function categoryLabel(key:string){
 const c=PLACE_CATEGORIES.find(x=>x.key===key);
 if(c)return c.label;
 return key?key.charAt(0).toUpperCase()+key.slice(1):"";
}
/** The visitor's approximate location from the request (Vercel's edge adds it to
 *  every request) — the same source the place page and /api/geo use. Null when the
 *  edge didn't add it (off Vercel, or a request with no location). */
export function visitorFromHeaders(h:Headers):{lat:number;lng:number}|null{
 const lat=Number(h.get("x-vercel-ip-latitude")),lng=Number(h.get("x-vercel-ip-longitude"));
 if(!Number.isFinite(lat)||!Number.isFinite(lng)||(lat===0&&lng===0))return null;
 return{lat,lng};
}
/** The site's default location (Sunrise, DEFAULT_ZIP 33326) — the fallback when the
 *  visitor's location is unknown, so the browse still orders by proximity instead of
 *  falling back to alphabetical. */
export const DEFAULT_VISITOR={lat:CITY_COORDS["Sunrise, FL"][0],lng:CITY_COORDS["Sunrise, FL"][1]};
/** Miles from a visitor's approximate location to a place, or null when either end is unknown. */
export function milesToPlace(place:{latitude:number|null;longitude:number|null},visitor:{lat:number;lng:number}|null){
 if(!visitor||place.latitude==null||place.longitude==null)return null;
 const mi=milesBetween(visitor.lat,visitor.lng,place.latitude,place.longitude);
 return Number.isFinite(mi)?mi:null;
}
/** Nearest first; places with no distance go last (stable order otherwise). */
export function sortPlacesByDistance<T extends {miles:number|null|undefined}>(items:T[]):T[]{
 return [...items].sort((a,b)=>{
  const x=a.miles,y=b.miles;
  if(x==null&&y==null)return 0;
  if(x==null)return 1;
  if(y==null)return -1;
  return x-y;
 });
}
