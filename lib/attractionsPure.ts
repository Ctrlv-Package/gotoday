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
 *  findable under the Free filter, and places have no such need). The price comes from the
 *  place's summary line ("Daily 9:30 AM–5 PM · from $24"): the "from $X" is the verified
 *  adult admission, not the full price list — the full list lives on the official page
 *  the summary line links to. */
export function admissionLabel(a:{paid:boolean;summaryLine?:string|null}){
 if(!a.paid)return "Free";
 const m=(a.summaryLine||"").match(/from\s*(\$[\d,]+(?:\.\d{1,2})?)/i);
 return m?`from ${m[1]}`:"Price not listed";
}
/** "12.4 mi" for a distance in miles; "" when there is no distance to show. */
export function distanceText(mi:number|null|undefined){
 return mi!=null&&Number.isFinite(mi)?`${mi.toFixed(1)} mi`:"";
}
/** One address line: the street address with the town once. Seeds store the full
 *  "street, Town, ST ZIP" address, so joining address + town repeats the town
 *  ("16405 SW 177th Ave, Miami, FL 33187, Miami, FL"). A street-only address
 *  still gets the town appended; a missing side just returns the other one. */
export function fullAddress(address:string|null|undefined,town:string|null|undefined){
 const a=(address||"").trim(),t=(town||"").trim();
 if(!a)return t;
 if(!t)return a;
 const norm=(s:string)=>s.toLowerCase().replace(/\s+/g," ").trim();
 if(norm(a).includes(`, ${norm(t)}`)||norm(a).endsWith(norm(t)))return a;
 return `${a}, ${t}`;
}
/** The share text for a place — same shape as the event share text
 *  (title — when · where): name, the summary line when known, town. */
export function placeShareText(name:string,summaryLine:string|null|undefined,town:string|null|undefined){
 const parts=[summaryLine&&String(summaryLine).trim(),town&&String(town).trim()].filter(Boolean);
 return parts.length?`${name} — ${parts.join(" · ")}`:name;
}
/** The canonical path for a place page. */
export function placeSharePath(slug:string){return `/places/${slug}`;}
/** A DB `date` column arrives from node-postgres as a JS `Date`, not a "YYYY-MM-DD"
 *  string — normalize at the boundary so `lastChecked` is always the string its
 *  type declares (a Date stringified into `new Date("...T12:00:00")` is Invalid). */
export function dateToYmd(v:unknown){
 if(v instanceof Date)return v.toISOString().slice(0,10);
 return v==null?null:String(v);
}

// ---- Browse (2B): categories, proximity ----
// The browse filters by category — chips, not tabs — and orders by proximity, the
// same one-scroll feed pattern as events. Phase 0 (Dec 27, 2026) merges the near
// pairs into eight, so no place is left without a home: a museum is a historic
// site, a zoo keeps its aquarium, water parks sit with theme parks, and the
// Christmas homes move out of "garden" into their own seasonal display lane.
// Theater, market, playground and sports join later, as areas earn them.
export const PLACE_CATEGORIES=[
 {key:"farm",label:"Farms"},
 {key:"garden",label:"Gardens"},
 {key:"museum",label:"Museums & historic sites"},
 {key:"zoo",label:"Zoos & aquariums"},
 {key:"water",label:"Water & theme parks"},
 {key:"park",label:"Parks & nature"},
 {key:"beach",label:"Beaches"},
 {key:"display",label:"Seasonal displays"},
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
/** The origin as a URL query string ("zip=33130" or "lat=..&lng=..", "" when none)
 *  — carried on place links so the browse and the place page measure from the
 *  same origin as the search that led there. Same precedence as visitorFromOrigin:
 *  precise lat/lng first, else the searched ZIP. Missing coordinates are never 0
 *  (Number(null) is 0), and (0,0) counts as absent. */
export function originQuery(o:{lat?:string|number|null;lng?:string|number|null;zip?:string|null}){
 const la=Number(o.lat),lo=Number(o.lng);
 if(Number.isFinite(la)&&Number.isFinite(lo)&&!(la===0&&lo===0))return `lat=${la}&lng=${lo}`;
 const z=(o.zip||"").trim();
 if(/^\d{5}$/.test(z))return `zip=${z}`;
 return "";
}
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

// ---- Hours: WHEN / TIME filter places by their hours (full integration) ----
// A place's hours live in its summary line ("Tue–Sun 10 AM–5 PM · from $13").
// The parser reads day ranges and opening times out of that text so the WHEN and
// TIME filters can ask "open on that day" / "open at that time". Anything it
// cannot read is unknown, and unknown never hides a place (fail-open): a place
// is only filtered out when its summary line positively says it is closed then.
const DAY_WORDS:Record<string,number>={sun:0,sunday:0,mon:1,monday:1,tue:2,tues:2,tuesday:2,wed:3,wednesday:3,thu:4,thur:4,thurs:4,thursday:4,fri:5,friday:5,sat:6,saturday:6};
export type ParsedHours={days:number[]|null;openMin:number|null;closeMin:number|null};
export function parseHours(hours:string|null|undefined):ParsedHours|null{
 const text=String(hours||"").toLowerCase().replace(/[–—]/g,"-").replace(/\s+/g," ").trim();
 if(!text)return null;
 let days:number[]|null=null,openMin:number|null=null,closeMin:number|null=null,found=false;
 const daySet=(a:number,b:number)=>{const s:number[]=[];let d=a;for(let i=0;i<7;i++){s.push(d);if(d===b)break;d=(d+1)%7}return s};
 const readDays=(s:string):number[]|null=>{
  if(/\bdaily\b|\bevery day\b|\beveryday\b/.test(s))return[0,1,2,3,4,5,6];
  if(/\bweekdays?\b/.test(s))return[1,2,3,4,5];
  if(/\bweekends?\b/.test(s))return[6,0];
  const m=s.match(/([a-z]+)\s*(?:-|to|through)\s*([a-z]+)/);
  if(m&&DAY_WORDS[m[1]]!=null&&DAY_WORDS[m[2]]!=null)return daySet(DAY_WORDS[m[1]],DAY_WORDS[m[2]]);
  const one=s.match(/\b(mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday|sun|sunday)s?\b/);
  if(one)return[DAY_WORDS[one[1]]];
  return null;
 };
 const readTime=(s:string):[number,number]|null=>{
  if(/\b24\s*hours?\b/.test(s)||/\bopen\s*24\b/.test(s))return[0,1440];
  const m=s.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)/);
  if(!m||(!m[3]&&!m[6]))return null;
  const toMin=(h:string,mi:string|undefined,ap:string|undefined,otherAp:string|undefined)=>{
   let n=Number(h);const a=(ap||otherAp||"").toLowerCase();
   if(a==="pm"&&n<12)n+=12;if(a==="am"&&n===12)n=0;
   return n*60+Number(mi||0);
  };
  let o=toMin(m[1],m[2],m[3],m[6]),c=toMin(m[4],m[5],m[6],m[3]);
  if(c<=o)c+=1440;
  return[o,c];
 };
 for(const clause of text.split(";")){
  const c=clause.trim();if(!c)continue;
  if(/closed/.test(c)){
   // "closed Mondays" removes days — but only from a known set; a hours line
   // that only says what is closed says nothing about the other days.
   if(days){const off=readDays(c.replace(/.*closed\s*(on)?/,""));if(off)days=days.filter(d=>!off.includes(d));}
   continue;
  }
  const d=readDays(c);
  if(d){days=days?Array.from(new Set([...days,...d])):d;found=true;}
  const t=readTime(c);
  if(t){if(openMin==null){openMin=t[0];closeMin=t[1];}found=true;}
 }
 if(!found)return null;
 return{days,openMin,closeMin};
}
function openOnWeekday(parsed:ParsedHours|null,weekday:number):boolean{
 if(!parsed||!parsed.days)return true;
 return parsed.days.includes(weekday);
}
/** Open on this date? Unknown hours never hide a place (fail-open). */
export function isOpenOn(parsed:ParsedHours|null,d:Date):boolean{return openOnWeekday(parsed,d.getDay())}
/** TIME buckets, the same windows the event TIME filter uses (Morning before noon,
 *  Afternoon noon–5 PM, Evening from 5 PM) — a place counts when its hours overlap
 *  the bucket, since a place is open across a span, not at one instant. */
export const TIME_BUCKETS={morning:{start:0,end:720},afternoon:{start:720,end:1020},evening:{start:1020,end:1440}} as const;
export type TimeBucket=keyof typeof TIME_BUCKETS;
/** Open at any point in this bucket on this weekday? Unknown hours or unknown
 *  times never hide a place; a place closed that day is closed for every bucket. */
export function isOpenDuring(parsed:ParsedHours|null,weekday:number,bucket:TimeBucket):boolean{
 if(!parsed)return true;
 if(parsed.days&&!parsed.days.includes(weekday))return false;
 if(parsed.openMin==null||parsed.closeMin==null)return true;
 const b=TIME_BUCKETS[bucket];
 return parsed.openMin<b.end&&parsed.closeMin>b.start;
}
/** The concrete dates a WHEN range means, in Eastern time (the site's day):
 *  today, tomorrow, the coming weekend (Sat+Sun — today if today is Saturday),
 *  or one picked day. */
export function rangeDays(range:string,now=new Date()):string[]{
 const p=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
 const g=(t:string)=>p.find(x=>x.type===t)?.value||"";
 const base=new Date(`${g("year")}-${g("month")}-${g("day")}T12:00:00Z`);
 const ymd=(d:Date)=>d.toISOString().slice(0,10);
 const add=(n:number)=>{const d=new Date(base);d.setUTCDate(d.getUTCDate()+n);return ymd(d)};
 if(/^\d{4}-\d{2}-\d{2}$/.test(range))return[range];
 if(range==="tomorrow")return[add(1)];
 if(range==="weekend"){
  const day=base.getUTCDay(),n=(6-day+7)%7,sat=add(n);
  const sd=new Date(sat+"T12:00:00Z");sd.setUTCDate(sd.getUTCDate()+1);
  return[sat,ymd(sd)];
 }
 return[add(0)];
}
/** One place against the home search filters (the server applies this after the
 *  name match): distance, admission, category, setting (Indoor/Outdoor), and
 *  open-on-those-days / open-in-that-time via the summary line's hours. Unknown distance,
 *  unknown hours, or unknown setting never hide a place — only a positive
 *  mismatch does. */
export function placeMatchesFilters(a:{category:string;paid:boolean;miles:number|null|undefined;summaryLine:string|null|undefined;setting?:string|null},f:{radius?:number|null;paid?:string;cats?:string[];days?:string[];time?:string;setting?:string}):boolean{
 if(f.radius!=null&&a.miles!=null&&a.miles>f.radius)return false;
 if(f.paid==="free"&&a.paid)return false;
 if(f.paid==="paid"&&!a.paid)return false;
 if(f.cats&&f.cats.length&&!f.cats.includes(a.category))return false;
 // Setting: a place with no setting on file is never hidden by it (fail-open);
 // "both" counts for either side, the same as an event tagged both.
 const s=(f.setting||"").toLowerCase();
 if(s==="indoor"||s==="outdoor"){
  const ps=(a.setting||"").toLowerCase();
  if(ps&&ps!=="both"&&ps!==s)return false;
 }
 const days=(f.days||[]).filter(Boolean);
 const time=(f.time||"").toLowerCase();
 if(!days.length&&!time)return true;
 const parsed=parseHours(a.summaryLine);
 if(time==="morning"||time==="afternoon"||time==="evening"){
  // A time with no day: open in that bucket on any day of the week.
  const weekdays=days.length?days.map(d=>new Date(d+"T12:00:00").getDay()):[0,1,2,3,4,5,6];
  return weekdays.some(w=>isOpenDuring(parsed,w,time as TimeBucket));
 }
 if(days.length)return days.some(d=>openOnWeekday(parsed,new Date(d+"T12:00:00").getDay()));
 return true;
}

/** The default browse/search radius for places, in miles — the same 25 the home
 *  search starts on. */
export const DEFAULT_PLACE_RADIUS_MI=25;
/** "Quiet day" (Pedro, Dec 27, 2026): fewer than this many events today within the
 *  set distance, after the visitor's filters — the day the home page suggests a
 *  place to go instead ("Nothing on today? Go here"). */
export const QUIET_DAY_MAX_EVENTS=3;
/** The town nearest a visitor's location ("Sunrise, FL"), for browse copy that names
 *  the area instead of hard-coding "South Florida". The nearest known town wins;
 *  a visitor with no location gets the site default. */
export function nearestTown(lat:number|undefined,lng:number|undefined):string{
 if(lat==null||lng==null||!Number.isFinite(lat)||!Number.isFinite(lng))return "Sunrise, FL";
 let best="Sunrise, FL",bestMi=Infinity;
 for(const [name,[tlat,tlng]] of Object.entries(CITY_COORDS)){
  const mi=milesBetween(lat,lng,tlat,tlng);
  if(mi<bestMi){bestMi=mi;best=name;}
 }
 return best;
}
