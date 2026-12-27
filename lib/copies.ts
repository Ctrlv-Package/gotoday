import {db} from "./db";
import {bestPicture,isGenericPicture} from "./pictures";
import {stockPicture} from "./stockPhotos";
import {isAdminPhotoSource} from "./images";
import {choosePlace} from "./places";
import {isPaid,feeInText} from "./facets";

// The same event often reaches us several times (the city's calendar, the city's Instagram, a round-up account,
// Ticketmaster). The cards merge those copies into one; an event page opens just one of them. So the page looks up the
// other copies the same way the cards do (same day, same area, mostly the same title) and fills in what its own
// listing lacks: the photo, a real description, the ages, and the cost call (Free/Paid — a page must never
// disagree with its own card about that).
const STOP=new Set(["the","and","of","a","at","in","on","for","with","to","annual","city","town","village","free","fl","event","day","night","2025","2026","2027"]);
const words=(t:string)=>new Set(t.toLowerCase().replace(/&/g," and ").replace(/[^a-z0-9]+/g," ").split(" ").filter(w=>w.length>2&&!STOP.has(w)));
const flat=(t:string)=>t.toLowerCase().replace(/[^a-z0-9]+/g,"");
const town=(x:string)=>String(x||"").toLowerCase().replace(/^ft\.?\s/,"fort ").replace(/,.*$/,"").trim();
const partOf=(t:string)=>/^(opening|closing) reception|^vip\b|\bpreview\b|after ?party|pre-?show|meet (and|&) greet|costume contest/i.test(t);
const roundup=(s:string)=>/^(Miami Residents|Weekend Broward|The Broward Scene|To Do with Kids (Broward|Miami)) · Instagram$/.test(s);
export function sameEvent(a:string,b:string){
 if(partOf(a)!==partOf(b))return false;
 // One title inside the other counts only as whole words and with enough to it: "Time" (a show) is not "Tech Time"
 // or "Funtime" — that borrowed one show's picture onto every library "… Time" program in town.
 const fa=flat(a),fb=flat(b);
 if(fa.length>=4&&fb.length>=4&&(fa.includes(fb)||fb.includes(fa))){
  const sp=(t:string)=>` ${t.toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9]+/g," ").trim()} `;
  const [s1,l1]=fa.length<=fb.length?[sp(a),sp(b)]:[sp(b),sp(a)];
  if(Math.min(fa.length,fb.length)>=8&&l1.includes(s1))return true;
 }
 const wa=words(a),wb=words(b);let hit=0;for(const x of wa)if(wb.has(x))hit++;
 const small=Math.min(wa.size,wb.size);
 // A one-word title ("Time", "Yoga") must be a distinctive word (6+ letters, like "Misery") to match a longer one.
 if(small===1){const one=[...(wa.size===1?wa:wb)][0];if(one.length<6)return false}
 return small>0&&hit>=Math.min(2,small)&&hit/small>=0.6;
}
const thin=(d:string)=>!d||/^Official .* event\.$/.test(d)||/^Posted by @/.test(d)||d.length<40;
export const expired=(u:string)=>{const oe=/cdninstagram\.com|fbcdn\.net/.test(u)&&u.match(/[?&]oe=([0-9A-Fa-f]{8})/);return!!oe&&parseInt(oe[1],16)*1000<Date.now()};

// Place-kind words: they name the kind of place, not the place ("center",
// "theater", "park"). Two venue names share a distinctive phrase when they
// share two consecutive words and at least one of them names the place.
const VENUE_KIND=new Set(["center","centre","theater","theatre","hall","park","library","museum","auditorium","arena","studio","gallery","school","church","club","cafe","restaurant","bar","hotel","plaza","square","garden","gardens","arts","performing","fort","lauderdale","beach","miami","palm","dade","county","north","south","east","west","new","saint","st"]);
const venueNorm=(v:string)=>String(v||"").toLowerCase().replace(/&/g," and ").replace(/[^a-z0-9]+/g," ").trim();
const venueBigrams=(v:string)=>{const w=venueNorm(v).split(" ").filter(Boolean);const out=new Set<string>();for(let i=0;i+1<w.length;i++){const a=w[i],b=w[i+1];if((a.length>=5&&!VENUE_KIND.has(a))||(b.length>=5&&!VENUE_KIND.has(b)))out.add(`${a} ${b}`)}return out};
/** Two venue names name the same place: one contains the other, or they share
 *  a distinctive two-word phrase ("Broward Center for the Performing Arts"
 *  and "Au-Rene Theater at the Broward Center" share "broward center").
 *  A missing venue never blocks — the title and town still have to agree.
 *  Conservative by design: it misses nicknames ("MODS" vs "Museum of Discovery
 *  and Science") rather than calling two different places one. */
export function venuesCompatible(a?:string|null,b?:string|null):boolean{
 if(!a||!b)return true;
 const na=venueNorm(a),nb=venueNorm(b);
 if(na&&nb&&(na.includes(nb)||nb.includes(na)))return true;
 const ba=venueBigrams(a),bb=venueBigrams(b);
 for(const g of ba)if(bb.has(g))return true;
 return false;
}
/** The same production, possibly a different performance: the same show on the
 *  same day at the same place — a touring musical's 1 PM matinee and 6:30 PM
 *  evening show. The performances stay separate listings (different times),
 *  but the production's facts — cost, official link — are shared: a price
 *  stated on any performance is the production's price, and a ticket page
 *  beats a login-walled social link. A title alone is never enough: the town
 *  must agree and the venues must be compatible, so two "Holiday Concert"s at
 *  different halls on the same day stay separate. */
export function sameProduction(a:{title:string;venue?:string|null;city?:string},b:{title:string;venue?:string|null;city?:string}):boolean{
 if(!sameEvent(a.title,b.title))return false;
 const ta=town(a.city||""),tb=town(b.city||"");
 if(ta&&tb&&ta!==tb)return false;
 return venuesCompatible(a.venue,b.venue);
}

type Fillable={id:number;source:string;title:string;venue?:string|null;address?:string|null;category?:string|null;tags?:string[];stockImage?:boolean;backupImage?:string;description:string;image:string|null;officialUrl?:string;city:string;lat:number|null;lng:number|null;ageMin:number|null;ageMax:number|null;start:Date;end?:Date|null;tz:string;goodToKnow?:string|null;isFree?:boolean;priceText?:string|null;freeAssumed?:boolean};
// The day scan below is the site's heaviest read: every event page used to run it fresh (Neon showed it at
// 172k calls in 3 days, ~1 MB a call, against a 0.49 GB database). The rows for one day barely change between
// ingestion runs, so they are cached per day, in the same module-level style as lib/stockPhotos caches its
// library. Only the borrowed fill (photo/description/ages/cost from copies) can go stale, and only up to
// DAY_CACHE_TTL_MS; the event's own fields always come from the fresh loadEvent query. A failed scan is never
// cached, so the next call retries. Serverless instances do not share this memory, so the win is per instance —
// but warm instances serve most traffic, and the call count still collapses from per-page-view to per-day.
const DAY_CACHE_TTL_MS=60*60e3;
const DAY_CACHE_MAX_DAYS=14;
const dayCache=new Map<string,{at:number;rows:any[]}>();
async function dayRows(day:string):Promise<any[]>{
 const hit=dayCache.get(day);
 if(hit&&Date.now()-hit.at<DAY_CACHE_TTL_MS)return hit.rows;
 let rows:any[];
 try{rows=(await db.query(`select e.id,e.title,e.description,e.good_to_know,e.image_url,e.official_url,e.city,e.age_min,e.age_max,e.start_at,e.end_at,e.is_free,e.free_assumed,e.price_text,e.tags,s.name as source,v.name as venue,v.address,
   coalesce(v.latitude,e.latitude) as lat,coalesce(v.longitude,e.longitude) as lng
  from events e join sources s on s.id=e.source_id left join venues v on v.id=e.venue_id
  where e.local_date=$1::date and e.status='active' limit 3000`,[day])).rows}catch{return []}
 dayCache.set(day,{at:Date.now(),rows});
 for(const [d,v] of dayCache)if(Date.now()-v.at>=DAY_CACHE_TTL_MS)dayCache.delete(d);
 while(dayCache.size>DAY_CACHE_MAX_DAYS){const oldest=[...dayCache.entries()].sort((a,b)=>a[1].at-b[1].at)[0];if(!oldest)break;dayCache.delete(oldest[0])}
 return rows;
}
export type CostEvidence={isFree?:boolean;priceText?:string|null;title?:string;desc?:string;tags?:string[];freeAssumed?:boolean};
/** The organizer's stated cost for one listing, the same reading the list route
 *  makes per row (app/api/events/route.ts): a $ amount or a named fee is "paid",
 *  a "free"/"no cost" price is "free". */
function rowCost(c:CostEvidence):{stated:"paid"|"free"|null;paid:boolean}{
 const pt=String(c.priceText||"");
 let stated:"paid"|"free"|null=/\$\s?[1-9]/.test(pt)||feeInText({title:c.title,desc:c.desc,priceText:c.priceText||undefined})?"paid":/\bfree\b|no (cost|charge)/i.test(pt)?"free":null;
 if(stated==="paid"&&/(^|[\s:–-])free\b/i.test(c.title||"")&&!/\$\s?[1-9]/.test(`${c.title||""} ${c.desc||""}`))stated=null;
 if(stated==="free"&&/\$\s?[1-9]\d*[^.]{0,30}\b(per (person|child|adult|ticket|family)|each|admission|tickets?|pp)\b|tickets? (are|cost|on sale)[^.]{0,30}\$\s?[1-9]/i.test(`${c.title||""} ${c.desc||""}`))stated="paid";
 const paid=stated==="free"?false:isPaid({title:c.title||"",desc:c.desc||"",tags:c.tags||[],priceText:c.priceText||undefined});
 return{stated,paid};
}
/** The same Free/Paid call the list route makes when it merges copies
 *  (app/api/events/route.ts mergeCopy), folded over every copy: a stated price on
 *  any copy makes the event paid; otherwise free when any copy is free. Paid
 *  always wins, so a city calendar that just doesn't mention the $5 doesn't make
 *  a ticketed show free — and a copy that states "Free admission" settles it
 *  free. Pure, so tests can drive it directly. */
export function mergeCost(self:CostEvidence,copies:CostEvidence[]):{isFree:boolean;priceText?:string;freeAssumed?:boolean}{
 const rows=[self,...copies].map(c=>({...c,...rowCost(c)}));
 let m={isFree:!!self.isFree,priceText:self.priceText||undefined,stated:rows[0].stated,paid:rows[0].paid};
 for(const o of rows.slice(1)){
  // mergeCopy reads keep.paid before the stated branches below touch m.paid — except
  // when the combined stated cost is free, where it clears both copies' inferred paid
  // flags first (keep/other are reassigned paid:false in the free branch). So a bare
  // "Paid" tag on one copy must not override an explicit "Free admission" on another:
  // the card stays Free there, and so must the page.
  const keepPaid=m.paid;
  const stated=m.stated==="paid"||o.stated==="paid"?"paid":m.stated==="free"||o.stated==="free"?"free":null;
  if(stated==="free"){m.paid=false;m.stated="free";m.isFree=true;if(!m.priceText)m.priceText=o.priceText||undefined;}
  if(stated==="paid"){m.paid=true;m.stated="paid";if(!m.priceText||!/\$/.test(m.priceText))m.priceText=[m.priceText,o.priceText].find(x=>x&&/\$/.test(x))??undefined;}
  if(stated!=="free"&&(keepPaid||o.paid)){m.paid=true;m.isFree=false;}
  if(!m.isFree&&o.isFree&&!m.paid)m.isFree=true;
 }
 // Assumed-Free survives only when nothing says otherwise: a stated price on any copy, or a
 // verified Free on any copy, clears it. Rows saved before the flag existed read as verified
 // (freeAssumed undefined), so they never gain a warning from a merge. Absent means verified:
 // the flag is only ever present when true.
 const verifiedFree=rows.some(r=>r.isFree&&!r.freeAssumed)||m.stated==="free";
 if(m.isFree&&!m.paid&&!verifiedFree&&rows.some(r=>r.isFree))return{isFree:m.isFree,priceText:m.priceText,freeAssumed:true};
 return{isFree:m.isFree,priceText:m.priceText};
}
/** One card's production facts, for the list route's same-production pass. */
export type ProductionCard={title:string;venue?:string|null;city?:string;date?:string;time?:string;url?:string;desc?:string;isFree?:boolean;priceText?:string|null;freeAssumed?:boolean;paid?:boolean;facets?:string[];tags?:string[]};
/** Share a production's facts between its performances on one day: the cost
 *  and the official link are the production's, not one performance's. A
 *  matinee that only says "Free" by silence and an evening show that states
 *  a price are the same show — the card and the page must not disagree about
 *  whether it costs money, and a ticket page beats a login-walled social link.
 *  The performances themselves stay separate cards (different times). Pure, so
 *  tests can drive it directly; the list route calls it over one day's kept
 *  cards, after the same-time merge. */
export function shareProductionEvidence(cards:ProductionCard[]):void{
 const igUrl=(u?:string)=>/instagram\.com/i.test(u||"");
 for(let i=0;i<cards.length;i++)for(let j=i+1;j<cards.length;j++){
  const a=cards[i],b=cards[j];
  if(a.date!==b.date||a.time===b.time)continue;   // same performance: the card merge already handled it
  if(!sameProduction(a,b))continue;
  // Cost: the same fold the card merge makes (mergeCost): a stated price on
  // either performance makes the production paid; an explicit "Free admission"
  // on either settles it free.
  const ev=(c:ProductionCard):CostEvidence=>({isFree:c.isFree,priceText:c.priceText,title:c.title,desc:c.desc,tags:c.tags||[],freeAssumed:c.freeAssumed});
  const ma=mergeCost(ev(a),[ev(b)]),mb=mergeCost(ev(b),[ev(a)]);
  for(const [c,m] of [[a,ma],[b,mb]] as const){
   c.isFree=m.isFree;c.priceText=m.priceText??c.priceText??undefined;c.freeAssumed=m.freeAssumed;
   if(!m.isFree){c.paid=true;
    if(c.facets)c.facets=[...c.facets.filter(f=>f!=="Free"),...(!c.facets.includes("Paid")?["Paid"]:[])];
    if(c.tags)c.tags=[...c.tags.filter(t=>!/^free$/i.test(t.trim())),...(!c.tags.some(t=>/^paid$/i.test(t.trim()))?["Paid"]:[])];}
   else if(c.facets&&!c.facets.includes("Free"))c.facets=[...c.facets,"Free"];
  }
  // Link: a ticket/venue page beats an Instagram permalink. The detail page's
  // fillFromCopies does the same for its own view; this keeps the card's link
  // honest too.
  if(igUrl(a.url)&&!igUrl(b.url)&&b.url)a.url=b.url;
  else if(igUrl(b.url)&&!igUrl(a.url)&&a.url)b.url=a.url;
 }
}
export async function fillFromCopies<T extends Fillable>(e:T):Promise<T>{
 const day=new Intl.DateTimeFormat("en-CA",{timeZone:e.tz,year:"numeric",month:"2-digit",day:"2-digit"}).format(e.start);
 const rows=(await dayRows(day)).filter((r:any)=>Number(r.id)!==e.id);
 const near=(r:any)=>(e.lat!=null&&e.lng!=null&&r.lat!=null&&Math.hypot((Number(r.lat)-e.lat)*69,(Number(r.lng)-e.lng!)*69*Math.cos(e.lat*Math.PI/180))<4)||(!!town(e.city)&&town(e.city)===town(r.city));
 // The organizer's own copies first, round-ups last.
 // Same matching as the cards: posts match by title nearby; two calendar listings only when they also start together.
 const ig=(x:string)=>/ · Instagram$/.test(x||"");
 const hm=(d:Date)=>new Intl.DateTimeFormat("en-GB",{timeZone:e.tz,hour:"2-digit",minute:"2-digit",hour12:false}).format(d);
 const timesOk=(r:any)=>{const a=hm(e.start),b=hm(new Date(r.start_at));return a==="00:00"||b==="00:00"||a===b};
 const copies=rows.filter((r:any)=>near(r)&&sameEvent(e.title,r.title)&&(ig(e.source)||ig(r.source)?timesOk(r):new Date(r.start_at).getTime()===e.start.getTime())).sort((a:any,b:any)=>(roundup(a.source)?1:0)-(roundup(b.source)?1:0));
 const out={...e};
 // A photo the admin set for this listing is an explicit choice: it wins over any
 // copy's picture, and it is never an "Illustrative photo" (stockImage stays unset).
 // The stored bytes are checked below like every other /img/ picture, so a copy
 // whose bytes are gone still falls through to a library photo.
 let adminPhoto:string|null=null;
 if(e.image&&/^\/img\/[0-9a-f]{24}$/.test(e.image)){
  const r=await db.query("select source_url from images where key=$1",[e.image.slice(5)]).catch(()=>({rows:[]}));
  if(isAdminPhotoSource(String((r as any).rows[0]?.source_url||"")))adminPhoto=e.image;
 }
 // The picture: the same rule the card uses (lib/pictures), over this listing and all its copies.
 const all=[{id:e.id,image:e.image||"",source:e.source,title:e.title},...copies.map((r:any)=>({id:r.id,image:r.image_url||"",source:r.source,title:r.title}))]
  .filter(p=>p.image&&!expired(p.image)&&!/ticketm\.net\/dam\/c\//.test(p.image)&&!isGenericPicture(p.image));
 const urls=[...new Set(all.map(p=>p.image).filter(u=>!/static\.libnet\.info|ticketm\.net/.test(u)))];
 const shared=urls.length?new Set((await db.query("select image_url from events where image_url=any($1) group by image_url having count(distinct lower(title))>=3",[urls]).catch(()=>({rows:[]}))).rows.map((r:any)=>r.image_url)):new Set();
 out.image=adminPhoto||bestPicture(e.title,all.filter(p=>!shared.has(p.image)))||null;
 if(!out.image)out.image=(await familyPictures([{title:e.title,city:e.city}])).get(familyKey(e.title,e.city))||null;
 // A stored picture (/img/…) that has since been cleaned out of storage is no picture.
 if(out.image&&/^\/img\//.test(out.image)){const r:any=await db.query("select 1 from images where key=$1",[out.image.slice(5)]).catch(()=>null);if(r&&r.rowCount===0)out.image=null}
 // The place: the shared choice (lib/places) over this listing and all its copies.
 {const pl=choosePlace([{id:e.id,venue:e.venue,address:e.address,city:e.city,source:e.source,lat:e.lat,lng:e.lng},...copies.map((r:any)=>({id:r.id,venue:r.venue,address:r.address,city:r.city,source:r.source,lat:r.lat!=null?Number(r.lat):null,lng:r.lng!=null?Number(r.lng):null}))]);
  if(pl&&pl.id!==e.id||pl&&pl.venue!==e.venue){out.venue=pl.venue||null;out.address=pl.address||null;if(pl.lat!=null){out.lat=pl.lat;out.lng=pl.lng??out.lng}if(pl.city)out.city=pl.city}}
 // Always keep a library photo ready as the backup, for any picture that fails to load in the browser.
 // The pick is a pure function of the event (title + final venue — the same call the feed route makes),
 // so the card and this page resolve the same photo; the backup avoids only this event's own picture.
 {const p=await stockPicture({title:e.title,desc:e.description,category:e.category||undefined,tags:e.tags,ageMax:e.ageMax,source:e.source,venue:out.venue||e.venue},out.image?new Set([out.image]):undefined,{eventId:String(e.id),forBackup:!!out.image});
  if(p&&!out.image){out.image=p;out.stockImage=true}else if(p)out.backupImage=p}
 // Same production, different performance (a matinee and an evening show of one
 // musical): the performances stay separate listings, but the production's cost
 // and ticket link are shared — a price stated on any performance is the
 // production's price, and a ticket page beats a login-walled social link.
 // Time, photo, description and ages are never borrowed across performances.
 const production=rows.filter((r:any)=>!copies.includes(r)&&sameProduction({title:e.title,venue:e.venue,city:e.city},{title:r.title,venue:r.venue,city:r.city}));
 if(!copies.length&&!production.length)return out;

 // The cost call the list route makes when it merges copies (see mergeCost): the page
 // opens one listing, so without this its Free/Paid badge can disagree with the card —
 // db-3981018's own row says not-free while the card says Free from another copy of
 // the same concert. The production's other performances count as evidence too: a
 // Ticketmaster copy that states a price makes the Instagram matinee Paid.
 // Facets are untouched (display only, like the card's chip row).
 if("isFree" in out){
  const m=mergeCost({isFree:out.isFree,priceText:out.priceText,title:out.title,desc:out.description,tags:out.tags,freeAssumed:out.freeAssumed},[...copies,...production].map((r:any)=>({isFree:!!r.is_free,priceText:r.price_text,title:r.title,desc:r.description,tags:Array.isArray(r.tags)?r.tags:[],freeAssumed:!!r.free_assumed})));
  out.isFree=m.isFree;out.priceText=m.priceText??null;out.freeAssumed=m.freeAssumed;
 }

 // The official link: a ticket/venue page from the same production beats this
 // listing's Instagram permalink (a login wall for logged-out visitors).
 if(!out.officialUrl||/instagram\.com/i.test(out.officialUrl)){
  const u=[...production,...copies].map((r:any)=>r.official_url).find((x:string)=>x&&/^https?:\/\//i.test(x)&&!/instagram\.com/i.test(x));
  if(u)out.officialUrl=u;
 }
 if(!copies.length)return out;

 // No time on this listing ("all day"): use the time another copy states.
 if(hm(e.start)==="00:00"){const t=copies.find((r:any)=>hm(new Date(r.start_at))!=="00:00");if(t){out.start=new Date(t.start_at);if("end" in out)out.end=t.end_at?new Date(t.end_at):null}}
 if(thin(out.description)){const d=copies.find((r:any)=>!thin(r.description||""));if(d)out.description=d.description}
 if(!out.goodToKnow){const g=copies.find((r:any)=>r.good_to_know);if(g)out.goodToKnow=g.good_to_know}
 if(out.ageMin==null){const a=copies.find((r:any)=>r.age_min!=null);if(a){out.ageMin=a.age_min;out.ageMax=a.age_max}}
 return out;
}

// Recurring events (a weekly block party, a monthly art walk) often have a flyer on one date and none on another. An event
// with no picture of its own uses the picture of the same event on another date: same town, same title (by the same
// matching as copies), the saved pictures only (they don't expire), within ±90 days. Only pictures whose bytes are
// still stored are lent: a copy the purge deleted is no picture, and the borrower falls through to a library photo
// instead of serving a 404. Cards and event pages both use this.
// The town-set scan below is the listing side's heaviest read: every listing request with picture-less cards used to
// run it fresh (Neon showed it at 88k calls in 3 days, up to 8,000 rows a call). The rows for one set of towns barely
// change between ingestion runs, so they are cached per town set, in the same module-level style as the day scan above.
// Only borrowed pictures can go stale, and only up to FAMILY_CACHE_TTL_MS. A failed scan is never cached, so the next
// call retries. Serverless instances do not share this memory, so the win is per instance — but warm instances serve
// most traffic, and the call count still collapses from per-listing-request to per-town-set per hour.
const FAMILY_CACHE_TTL_MS=60*60e3;
const FAMILY_CACHE_MAX_SETS=50;
const familyCache=new Map<string,{at:number;rows:any[];shared:Set<string>}>();
function storeFamily(key:string,rows:any[],shared:Set<string>){
 familyCache.set(key,{at:Date.now(),rows,shared});
 for(const [k,v] of familyCache)if(Date.now()-v.at>=FAMILY_CACHE_TTL_MS)familyCache.delete(k);
 while(familyCache.size>FAMILY_CACHE_MAX_SETS){const oldest=[...familyCache.entries()].sort((a,b)=>a[1].at-b[1].at)[0];if(!oldest)break;familyCache.delete(oldest[0])}
}
export async function familyPictures(wanted:{title:string;city:string}[]):Promise<Map<string,string>>{
 const out=new Map<string,string>();const towns=[...new Set(wanted.map(w=>town(w.city)).filter(Boolean))];
 if(!towns.length)return out;
 const key=[...towns].sort().join("|");
 const hit=familyCache.get(key);
 let rows:any[];let shared:Set<string>;
 if(hit&&Date.now()-hit.at<FAMILY_CACHE_TTL_MS){rows=hit.rows;shared=hit.shared}else{
  try{rows=(await db.query(`select e.id,e.title,e.city,e.image_url,s.name as source from events e join sources s on s.id=e.source_id
  where e.image_url like '/img/%' and e.local_date between current_date-90 and current_date+90
   and exists (select 1 from images i where '/img/'||i.key=e.image_url)
   and btrim(lower(regexp_replace(split_part(coalesce(e.city,''),',',1),'^ft\\.?\\s','fort ','i'))) = any($1::text[]) limit 8000`,[towns])).rows}catch{return out}
  if(!rows.length){storeFamily(key,[],new Set());return out}
  const imgs=[...new Set(rows.map((r:any)=>r.image_url))];
  // A picture several differently named events share is a cover, not this event's.
  let failed=false;
  try{shared=new Set((await db.query("select image_url from events where image_url=any($1) group by image_url having count(distinct lower(title))>=3",[imgs])).rows.map((r:any)=>r.image_url))}catch{shared=new Set();failed=true}
  if(!failed)storeFamily(key,rows,shared);
 }
 for(const w of wanted){
  const k=`${w.title}|${town(w.city)}`;if(out.has(k))continue;
  const pics=rows.filter((r:any)=>town(r.city)===town(w.city)&&!shared.has(r.image_url)&&sameEvent(w.title,r.title)).map((r:any)=>({id:r.id,image:r.image_url,source:r.source,title:r.title}));
  const best=bestPicture(w.title,pics);if(best)out.set(k,best);
 }
 return out;
}
export const familyKey=(title:string,city:string)=>`${title}|${town(city)}`;
