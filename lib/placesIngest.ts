// Automated places ingestion pipeline (Dec 27, 2026): Places follows the same
// structure as events — the pipeline consumes candidates, verifies them against
// their own site, and publishes the ones that pass. No per-place human
// confirmation: Pedro does not confirm places, photos or returning displays.
// The entire philosophy: you search what's around you and you can choose between
// places to go to or events to go to.
//
// Candidate sources, in priority order:
//  1. The daily-attraction listings our event ingestion rejects
//     ("not-discovery:daily-attraction" in rejected_events) — mined by source,
//     since the source usually IS the place. Retention: rejected_events rows are
//     pruned 2 days after their run (see /api/admin/cleanup), so the pipeline
//     must run at least every 2 days — and a candidate is kept in place_candidates
//     on first sight, so pruning never loses a lead once seen.
//  2. Venue data: top venues by active events in the pilot area.
//  3. The VENUE_ADMISSION seed list (known ticketed venues).
//  4. Place-like sources in the registry (a webpage source that IS a place).
// A photo is verified by provenance (the place's own site, or a Commons image
// whose title names the place) plus fetch validation — never a stock substitute,
// never an Instagram CDN link. A place publishes only with a stored photo;
// photo-less places are drafts, never in browse. A blocked or unreachable site
// flags the place for checking (verify_note) — it never drops it.
// Pilot first: South Florida tri-county only. Other areas come later, one at a time.
import {db} from "./db";
import {ensureSchema} from "./schema";
import {storeAdminPhotoFromUrl} from "./images";
import * as imagesLib from "./images";
import {fetchRetry} from "./http";
import {decodeEntities} from "./html";
import {isAttractionSlug,normVenueName,PLACE_CATEGORIES,parseHours} from "./attractionsPure";
import {admissionForVenue,VENUE_ADMISSION} from "./venueAdmission";
import {geocodeEvent,venueCoords} from "./ingestion/geocode";
import {CITY_COORDS,milesBetween} from "./cities";

/** rejected_events rows live ~2 days (cleanup deletes rows whose run started
 *  more than this ago) — the mine step reads exactly this window, and the
 *  candidate table keeps anything it has already seen. */
export const REJECTED_RETENTION_DAYS=2;
export const DAILY_ATTRACTION_REASON="not-discovery:daily-attraction";
/** The pilot area: South Florida tri-county, about 25 places. */
export const PILOT_AREA="south-florida";
/** Tri-county approximated as 60 mi around Sunrise: Jupiter (~54 mi) and
 *  Homestead (~48 mi) are in; Orlando (~180 mi) and Naples (~100 mi) are out. */
export const PILOT_CENTER:[number,number]=CITY_COORDS["Sunrise, FL"];
export const PILOT_RADIUS_MI=60;
export const MAX_VERIFY_PER_RUN=10;
export const MAX_REVERIFY_PER_RUN=25;
const UA={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36","Accept":"text/html,*/*;q=0.8","Accept-Language":"en-US,en;q=0.9"};
const CANDIDATE_STATUSES=["new","published","draft","needs-check","rejected","failed"] as const;
export type CandidateStatus=(typeof CANDIDATE_STATUSES)[number];
export type PlaceCandidate={id:number;sourceKey:string;sourceName:string;title:string;placeName:string|null;town:string|null;website:string|null;sourceUrl:string|null;category:string|null;status:string;reason:string|null;firstSeen:string|null;lastSeen:string|null};

/** A place name -> its URL slug (same rule as lib/sources/webpage's slug). */
export function placeSlug(name:string){
 return String(name||"").toLowerCase().replace(/^(the\s+)/,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,60);
}
/** A source name is usually the place itself ("Zoo Miami · Instagram") — the
 *  part before the " · " suffix is the place name. */
export function sourcePlaceName(sourceName:string){
 return String(sourceName||"").split(" · ")[0].trim();
}
const norm=(s:string)=>String(s||"").toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9]+/g," ").trim();
/** The dedupe key for a mined candidate: the source and the title, normalized. */
export function candidateKey(sourceName:string,title:string){
 return `${norm(sourceName)}|${norm(title)}`;
}
/** "Miami, FL" -> its coordinates, tolerating a bare town name ("Miami"). */
export function townCoords(town:string):{latitude:number;longitude:number}|null{
 const t=String(town||"").trim();if(!t)return null;
 const exact=CITY_COORDS[t];if(exact)return{latitude:exact[0],longitude:exact[1]};
 const city=t.split(",")[0].trim().toLowerCase();
 for(const [k,v] of Object.entries(CITY_COORDS))if(k.split(",")[0].trim().toLowerCase()===city)return{latitude:v[0],longitude:v[1]};
 return null;
}
/** In the pilot area (South Florida tri-county)? Unknown towns are not pilot towns. */
export function isPilotTown(town:string|null|undefined){
 const c=townCoords(String(town||""));if(!c)return false;
 return milesBetween(PILOT_CENTER[0],PILOT_CENTER[1],c.latitude,c.longitude)<=PILOT_RADIUS_MI;
}

// ---- The inclusion test (pure): a place is somewhere you go any day ----
// Excluded: libraries (event venues, and Broward alone has ~37 branches),
// civic buildings and schools (not public attractions), and program-like
// titles (a class or workshop is an event, not a place).
const PROGRAM_WORDS=/\b(class|classes|workshop|storytime|story time|program|programme|meeting|lecture|seminar|tryout|audition|registration|sign[- ]up|orientation|tour(?!ism))\b/i;
const CIVIC=/^(city|town|village)\s+of\b/i;
const CIVIC_BUILDING=/\b(city hall|town hall|county (courthouse|administration|center)|school|elementary|middle school|high school)\b/i;
export function passesInclusionTest(placeName:string,title:string):{ok:true}|{ok:false;reason:string}{
 const name=String(placeName||"").trim();
 if(!name)return{ok:false,reason:"no place name"};
 if(/librar/i.test(name))return{ok:false,reason:"library (event venue, not a Place)"};
 if(CIVIC.test(name)||CIVIC_BUILDING.test(name))return{ok:false,reason:"civic building or school, not a public attraction"};
 if(/^(online|virtual|tba|tbd|various|multiple)\b/i.test(name))return{ok:false,reason:"not a physical place"};
 if(PROGRAM_WORDS.test(String(title||"")))return{ok:false,reason:"a program or class, not a place"};
 return{ok:true};
}

// ---- Category guess (pure): keywords in the name or title, or null ----
// Null means "no guess" — the candidate waits for a category instead of
// publishing under a wrong one. The 8 merged pairs from Phase 0.
const CATEGORY_WORDS:[RegExp,string][]=[
 [/christmas|holiday lights|lights display|nativity|holiday house/i,"display"],
 [/museum|historic|history|heritage|monastery|mansion|planetarium|science center|science museum/i,"museum"],
 [/zoo|aquarium|wildlife|animal (park|sanctuary)/i,"zoo"],
 [/garden|botanical|arboretum|orchid|butterfly/i,"garden"],
 [/farm|ranch|grove|orchard|u-pick|berry picking|pumpkin patch/i,"farm"],
 [/beach|shore|oceanfront/i,"beach"],
 [/water park|amusement|theme park|rides|coaster|arcade|trampoline|mini golf|bowling/i,"water"],
 [/park|nature|preserve|trail|wetland|everglades|sanctuary|lagoon|riverwalk|boardwalk|state park/i,"park"],
];
export function guessCategory(placeName:string,title:string):string|null{
 const hay=`${placeName||""} ${title||""}`;
 for(const [re,key] of CATEGORY_WORDS)if(re.test(hay))return key;
 return null;
}
export function isPlaceCategory(key:string|null|undefined){
 return !!key&&PLACE_CATEGORIES.some(c=>c.key===key);
}

// ---- Hours and price, read off a place's own page (pure) ----
// The hours clause is a line the attractionsPure parser understands (a day
// word plus a time range) — so a line the page's hours filter can also read.
// A price is the adult "from $X" the summary line carries; never a guessed number.
export function hoursClauseFromText(text:string):string|null{
 const lines=String(text||"").split("\n").map(l=>l.replace(/\s+/g," ").trim()).filter(l=>l.length>2&&l.length<=160);
 const joined:string[]=[];
 for(let i=0;i<lines.length-1;i++)joined.push(`${lines[i]} ${lines[i+1]}`);
 const clean=(line:string)=>line.replace(/\s*[·|]\s*.*$/,"").trim().slice(0,100)||null;
 // A two-line clause (days on one line, hours on the next) is the most complete
 // hours statement a page has — try those first. A joined clause only counts
 // with both days and a time, so two unrelated lines never join into a clause.
 for(const line of joined){
  if(line.length>200||/\$/.test(line))continue;
  const p=parseHours(line);
  if(p&&p.days!=null&&p.openMin!=null)return clean(line);
 }
 // Then single lines. A clause needs a real time range: days alone
 // ("Monday - Friday") say nothing about the hours.
 for(const line of lines){
  if(line.length>200||/\$/.test(line))continue;
  const p=parseHours(line);
  if(p&&p.openMin!=null)return clean(line);
 }
 return null;
}
export function adultPriceFromText(text:string):string|null{
 const t=String(text||"");
 const from=t.match(/from\s*\$([\d,]+(?:\.\d{1,2})?)/i);
 if(from){
  // A membership price ("from $50/year") is not an admission price.
  const after=t.slice((t.indexOf(from[0])??0)+from[0].length,(t.indexOf(from[0])??0)+from[0].length+24).toLowerCase();
  if(!/month|year|membership/.test(after))return `$${from[1]}`;
 }
 const adult=t.match(/\$([\d,]+(?:\.\d{1,2})?)\s*(adult|adults|general admission|general)/i);
 if(adult)return `$${adult[1]}`;
 const adultFirst=t.match(/(adult|adults|general admission|general)\s*\$([\d,]+(?:\.\d{1,2})?)/i);
 if(adultFirst)return `$${adultFirst[2]}`;
 return null;
}
/** The summary line the place page shows: hours plus the verified "from $X",
 *  or "Hours not published" when the site states no hours. Never invented. */
export function buildSummaryLine(hoursClause:string|null,price:string|null):string{
 const h=(hoursClause||"").trim(),p=(price||"").trim();
 if(h&&p)return `${h} · from ${p}`;
 if(h)return h;
 if(p)return `Hours not published · from ${p}`;
 return "Hours not published";
}
/** The words a visitor sees on a page: no scripts, styles or menus; capped. */
export function pageText(html:string):string{
 const body=String(html||"").replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi," ").replace(/<!--[\s\S]*?-->/g," ")
  .replace(/<(br|p|div|li|h[1-6]|tr|section)\b[^>]*>/gi,"\n").replace(/<[^>]+>/g," ");
 return decodeEntities(body).split("\n").map(l=>l.replace(/[ \t\u00a0\u200b]+/g," ").trim()).filter(l=>l.length>1).join("\n").replace(/\n{2,}/g,"\n").slice(0,12000);
}
/** A page's share picture (og:image), resolved to an absolute URL — rejected
 *  when it looks like a logo, icon or favicon (the same rule the webpage source
 *  uses: a site-wide share graphic is not the place's photo). */
export function extractOgImage(html:string,baseUrl:string):string|null{
 const h=String(html||"");
 const img=h.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i)?.[1]
  ||h.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i)?.[1];
 if(!img||/logo|icon|favicon|avatar|seal|crest/i.test(img))return null;
 try{const u=new URL(img,baseUrl);return u.protocol==="http:"||u.protocol==="https:"?u.toString():null}catch{return null}
}
/** A page's own summary (og:description, else meta description), capped. */
export function extractMetaDescription(html:string):string|null{
 const h=String(html||"");
 const d=h.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)/i)?.[1]
  ||h.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i)?.[1]
  ||h.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/i)?.[1];
 if(!d)return null;
 return decodeEntities(d).replace(/\s+/g," ").trim().slice(0,300)||null;
}
// The significant words of a place name (3+ letters, minus stopwords) — the
// test a Commons title or a guide page must pass to count as showing the place.
const STOPWORDS=new Set(["the","and","for","with","family","center","centre"]);
export function placeNameTokens(name:string):string[]{
 return norm(name).split(" ").filter(w=>w.length>=3&&!STOPWORDS.has(w));
}
export function tokensMatch(tokens:string[],haystack:string):boolean{
 const hay=String(haystack||"").toLowerCase();
 const hits=tokens.filter(t=>hay.includes(t));
 return tokens.length===1?hits.length===1:hits.length>=2;
}
/** The next January 1 (a seasonal display verified now hides after this season
 *  and returns next season when the pipeline re-verifies it). */
export function nextJan1(from=new Date()):string{
 return `${from.getFullYear()+1}-01-01`;
}

// ---- Mining: where candidates come from ----
// Every mined row lands in place_candidates on first sight (upsert by
// source_key), so the 2-day rejected_events retention never loses a lead.
// A rejected candidate stays rejected; a needs-check candidate whose missing
// field turns up (a website, a town) goes back to 'new' for another try.
async function upsertCandidates(rows:{sourceKey:string;sourceName:string;title:string;placeName:string|null;town:string|null;website:string|null;sourceUrl:string|null;category:string|null;status:CandidateStatus;reason:string|null}[]):Promise<{seen:number;inserted:number}>{
 let inserted=0;
 for(const r of rows){
  const res=await db.query(`insert into place_candidates(source_key,source_name,title,place_name,town,website,source_url,category,status,reason)
   values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
   on conflict(source_key) do update set last_seen=now(),updated_at=now(),
    website=coalesce(place_candidates.website,excluded.website),
    town=coalesce(place_candidates.town,excluded.town),
    category=coalesce(place_candidates.category,excluded.category),
    source_url=coalesce(place_candidates.source_url,excluded.source_url),
    status=case when place_candidates.status='needs-check' and (excluded.website is not null or excluded.town is not null) then 'new' else place_candidates.status end,
    reason=case when place_candidates.status='needs-check' and (excluded.website is not null or excluded.town is not null) then null else place_candidates.reason end
   returning (xmax=0) as inserted`,[r.sourceKey,r.sourceName,r.title,r.placeName,r.town,r.website,r.sourceUrl,r.category,r.status,r.reason]).catch(()=>({rows:[]}));
  if(res.rows[0]?.inserted)inserted++;
 }
 return{seen:rows.length,inserted};
}
const isSocialUrl=(u:string|null|undefined)=>!!u&&/instagram\.com|facebook\.com|fbcdn\.net|cdninstagram\.com/i.test(u);
const isWebsiteUrl=(u:string|null|undefined)=>{if(!u)return false;try{const x=new URL(u);return (x.protocol==="http:"||x.protocol==="https:")&&!isSocialUrl(u)}catch{return false}};

/** Mine candidates for one area. The rejected daily-attraction listings come
 *  first (mined by source — the source usually IS the place); venue data,
 *  the VENUE_ADMISSION seed and place-like registry sources fill the rest. */
export async function mineCandidates(area:string):Promise<{mined:number;inserted:number;bySource:{rejected:number;venues:number;admission:number;sources:number}}>{
 if(area!==PILOT_AREA)throw new Error(`only the ${PILOT_AREA} pilot is wired — ${area} is not an area yet`);
 await ensureSchema();
 const bySource={rejected:0,venues:0,admission:0,sources:0};
 const rows:{sourceKey:string;sourceName:string;title:string;placeName:string|null;town:string|null;website:string|null;sourceUrl:string|null;category:string|null;status:CandidateStatus;reason:string|null}[]=[];
 // 1. Rejected daily-attraction listings (last 2 days — the retention window).
 //    raw_data carries only {date, url}: the venue is NOT stored, so the place
 //    name comes from the source name and the town from the venue lookup below.
 const rej=(await db.query(`select s.name as source_name, sc.url as source_url, sc.platform as platform,
   re.raw_title as title, re.raw_data->>'url' as url, count(*)::int as n
  from rejected_events re join sources s on s.id=re.source_id
  left join source_configs sc on sc.name=s.name
  where re.rejection_reason=$1
   and re.ingestion_run_id in (select id from ingestion_runs where started_at>=now()-interval '${REJECTED_RETENTION_DAYS} days')
  group by s.name, sc.url, sc.platform, re.raw_title, re.raw_data->>'url' order by n desc`,
  [DAILY_ATTRACTION_REASON]).catch(()=>({rows:[]}))).rows;
 for(const r of rej){
  const placeName=sourcePlaceName(String(r.source_name||""));
  const test=passesInclusionTest(placeName,String(r.title||""));
  const website=isWebsiteUrl(r.source_url)?String(r.source_url):null;
  rows.push({sourceKey:candidateKey(String(r.source_name),String(r.title)),sourceName:String(r.source_name),title:String(r.title),
   placeName:placeName||null,town:null,website,sourceUrl:isWebsiteUrl(r.url)?String(r.url):null,
   category:guessCategory(placeName,String(r.title)),status:test.ok?"new":"rejected",reason:test.ok?null:test.reason});
  bySource.rejected++;
 }
 // 2. Venue data: top venues by active events in the last 90 days.
 const venues=(await db.query(`select v.name, v.address, v.city, v.latitude, v.longitude, count(*)::int as n
  from venues v join events e on e.venue_id=v.id
  where e.status='active' and e.local_date>=current_date-90 and e.local_date<=current_date+30
  group by v.name, v.address, v.city, v.latitude, v.longitude order by n desc limit 60`).catch(()=>({rows:[]}))).rows;
 for(const v of venues){
  const city=String(v.city||"");if(!isPilotTown(city))continue;
  const name=String(v.name||"");
  const test=passesInclusionTest(name,"");
  rows.push({sourceKey:candidateKey("venue-data",`${name}|${city}`),sourceName:"venue-data",title:name,
   placeName:name,town:city||null,website:null,sourceUrl:null,
   category:guessCategory(name,""),status:test.ok?"new":"rejected",reason:test.ok?null:test.reason});
  bySource.venues++;
 }
 // 3. The VENUE_ADMISSION seed: known ticketed venues. A new entry becomes a
 //    candidate automatically. (Performance-only venues in the seed — Broward
 //    Center, added Dec 27 — are not places: they fail the category guess and
 //    wait in needs-check instead of publishing.)
 for(const key of Object.keys(VENUE_ADMISSION)){
  const exists=(await db.query("select 1 from attractions where venue_match=$1 limit 1",[key]).catch(()=>({rowCount:0}))).rowCount;
  if(exists)continue;
  const display=key.split(" ").map(w=>w.charAt(0).toUpperCase()+w.slice(1)).join(" ");
  rows.push({sourceKey:candidateKey("venue-admission",key),sourceName:"venue-admission",title:display,
   placeName:display,town:null,website:null,sourceUrl:null,
   category:guessCategory(display,""),status:"new",reason:null});
  bySource.admission++;
 }
 // 4. Place-like registry sources: a webpage source that IS a place (its own
 //    site is the website). City and library sources fail the inclusion test.
 const srcs=(await db.query("select name,url,platform,region from source_configs where enabled=true").catch(()=>({rows:[]}))).rows;
 for(const s of srcs){
  if(String(s.platform||"")!=="webpage")continue;
  const placeName=sourcePlaceName(String(s.name||""));
  const test=passesInclusionTest(placeName,"");
  if(!test.ok)continue;
  const region=String(s.region||"");
  rows.push({sourceKey:candidateKey(String(s.name),"webpage-source"),sourceName:String(s.name),title:placeName,
   placeName,town:/^[A-Za-z .]+, [A-Z]{2}$/.test(region)?region:null,
   website:isWebsiteUrl(s.url)?String(s.url):null,sourceUrl:null,
   category:guessCategory(placeName,""),status:"new",reason:null});
  bySource.sources++;
 }
 // Resolve towns for the mined rows from the venues table (one batched lookup):
 // a place with events has venue rows with the town, address and coordinates.
 const names=[...new Set(rows.map(r=>norm(r.placeName||"")).filter(Boolean))];
 const venueRows=names.length?(await db.query(`select btrim(regexp_replace(lower(name),'[^a-z0-9]+',' ','g')) as k,address,city,latitude,longitude from venues where btrim(regexp_replace(lower(name),'[^a-z0-9]+',' ','g'))=any($1) and city is not null`,[names]).catch(()=>({rows:[]}))).rows:[];
 const byVenue=new Map<string,any>();
 for(const v of venueRows)if(!byVenue.has(String(v.k)))byVenue.set(String(v.k),v);
 for(const r of rows){
  if(r.town)continue;
  const v=byVenue.get(norm(r.placeName||""));
  if(v&&v.city)r.town=String(v.city);
 }
 const res=await upsertCandidates(rows);
 return{mined:res.seen,inserted:res.inserted,bySource};
}

// ---- Verification: the place's own site is the authority ----
// Website resolution, in order: the source's own website (a real site, not a
// social profile); the venue's official_url from its accepted events; the
// rejected row's URL when it is a real website. Nothing found: needs-check.
async function resolveWebsite(c:PlaceCandidate):Promise<string|null>{
 if(isWebsiteUrl(c.website))return c.website;
 const v=(await db.query(`select e.official_url from events e join venues v on v.id=e.venue_id
  where btrim(regexp_replace(lower(v.name),'[^a-z0-9]+',' ','g'))=$1 and e.official_url is not null
   and e.official_url not like '%instagram.com%' and e.official_url not like '%facebook.com%'
  order by e.start_at desc limit 1`,[normVenueName(c.placeName||"")]).catch(()=>({rows:[]}))).rows[0];
 if(v&&isWebsiteUrl(v.official_url))return String(v.official_url);
 if(isWebsiteUrl(c.sourceUrl))return c.sourceUrl;
 return null;
}
async function fetchPage(url:string):Promise<{ok:true;html:string}|{ok:false;reason:string}>{
 try{
  const r=await fetchRetry(url,{headers:UA,cache:"no-store"},2,20000);
  if(!r.ok)return{ok:false,reason:`site unreachable (HTTP ${r.status})`};
  return{ok:true,html:await r.text()};
 }catch(e:any){return{ok:false,reason:`site unreachable (${String(e?.message||e).slice(0,120)})`}}
}
// Wikimedia Commons: the first image whose title names the place. The API
// needs a User-Agent or it 403s; the credit comes from the file's artist field.
async function commonsPhoto(placeName:string):Promise<{url:string;credit:string}|null>{
 try{
  const u=new URL("https://commons.wikimedia.org/w/api.php");
  u.searchParams.set("action","query");u.searchParams.set("format","json");
  u.searchParams.set("generator","search");u.searchParams.set("gsrsearch",placeName);
  u.searchParams.set("gsrnamespace","6");u.searchParams.set("gsrlimit","5");
  u.searchParams.set("prop","imageinfo");u.searchParams.set("iiprop","url|extmetadata");u.searchParams.set("iiurlwidth","960");
  const r=await fetchRetry(u.toString(),{headers:UA,cache:"no-store"},2,15000);
  if(!r.ok)return null;
  const j:any=await r.json().catch(()=>null);
  const pages=Object.values(j?.query?.pages||{});
  const tokens=placeNameTokens(placeName);
  for(const p:any of pages){
   const title=String(p?.title||"");
   if(!tokensMatch(tokens,title))continue;
   const info=p?.imageinfo?.[0];const thumb=String(info?.thumburl||info?.url||"");
   if(!/^https?:/.test(thumb))continue;
   const artist=String(info?.extmetadata?.Artist?.value||"").replace(/<[^>]+>/g,"").replace(/\s+/g," ").trim();
   return{url:thumb,credit:artist?`${artist}, via Wikimedia Commons`:"via Wikimedia Commons"};
  }
  return null;
 }catch{return null}
}
async function loadCandidate(id:number):Promise<PlaceCandidate|null>{
 const {rows}=await db.query("select * from place_candidates where id=$1",[id]).catch(()=>({rows:[]}));
 const r=rows[0];if(!r)return null;
 return{id:Number(r.id),sourceKey:r.source_key,sourceName:r.source_name,title:r.title,placeName:r.place_name,town:r.town,
  website:r.website,sourceUrl:r.source_url,category:r.category,status:r.status,reason:r.reason,
  firstSeen:r.first_seen?String(r.first_seen):null,lastSeen:r.last_seen?String(r.last_seen):null};
}
async function setCandidate(id:number,status:CandidateStatus,reason:string|null,extra?:{placeName?:string|null;town?:string|null;website?:string|null;category?:string|null}){
 await db.query(`update place_candidates set status=$2,reason=$3,place_name=coalesce($4,place_name),town=coalesce($5,town),website=coalesce($6,website),category=coalesce($7,category),updated_at=now() where id=$1`,
  [id,status,reason,extra?.placeName??null,extra?.town??null,extra?.website??null,extra?.category??null]).catch(()=>{});
}
// The publish upsert (mirrors the admin places route's SQL and its photo gate:
// a place only publishes with a stored photo; otherwise it is a draft). A
// curated row is never overwritten blindly — the pipeline fills only what it
// verified, and a stored photo is never replaced by a failed fetch.
async function upsertAttraction(a:{slug:string;name:string;town:string;category:string;address:string|null;latitude:number|null;longitude:number|null;website:string;summaryLine:string;hoursUrl:string;setting:null;paid:boolean;description:string;goodToKnow:null;photoUrl:string|null;imageUrl:string|null;photoCredit:string|null;photoSource:string|null;status:"draft"|"published";untilDate:string|null;photoStatus:string|null;venueMatch:string;lastChecked:string}):Promise<string|null>{
 const saved=await db.query(`insert into attractions(slug,name,town,category,address,latitude,longitude,website,summary_line,hours_url,setting,paid,description,good_to_know,photo_url,image_url,photo_credit,photo_source,status,until_date,photo_status,venue_match,last_checked)
  values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
  on conflict(slug) do update set name=excluded.name,town=excluded.town,category=excluded.category,
   address=coalesce(excluded.address,attractions.address),
   latitude=coalesce(excluded.latitude,attractions.latitude),longitude=coalesce(excluded.longitude,attractions.longitude),
   website=excluded.website,summary_line=excluded.summary_line,hours_url=excluded.hours_url,
   paid=excluded.paid,description=coalesce(nullif(excluded.description,''),attractions.description),
   photo_url=coalesce(excluded.photo_url,attractions.photo_url),
   image_url=coalesce(excluded.image_url,attractions.image_url),
   photo_credit=coalesce(excluded.photo_credit,attractions.photo_credit),
   photo_source=coalesce(excluded.photo_source,attractions.photo_source),
   status=excluded.status,until_date=excluded.until_date,
   photo_status=case when excluded.image_url is not null then 'stored' when excluded.photo_status is not null then excluded.photo_status else attractions.photo_status end,
   venue_match=excluded.venue_match,last_checked=excluded.last_checked,updated_at=now()
  returning slug`,[a.slug,a.name,a.town,a.category,a.address,a.latitude,a.longitude,a.website,a.summaryLine,a.hoursUrl,a.setting,
   a.paid,a.description,a.goodToKnow,a.photoUrl,a.imageUrl,a.photoCredit,a.photoSource,a.status,a.untilDate,
   a.photoStatus,a.venueMatch,a.lastChecked]).catch(()=>({rows:[]}));
 return saved.rows[0]?.slug??null;
}
async function uniqueSlug(placeName:string,town:string|null):Promise<string|null>{
 const base=placeSlug(placeName);if(!base||!isAttractionSlug(base))return null;
 const tries=[base,`${base}-${placeSlug(town||"")}`.replace(/-+$/,""),`${base}-2`,`${base}-3`].filter((v,i,arr)=>v&&arr.indexOf(v)===i);
 for(const slug of tries){
  const row=(await db.query("select name,town from attractions where slug=$1",[slug]).catch(()=>({rows:[]}))).rows[0];
  if(!row)return slug;
  if(norm(row.name)===norm(placeName)&&(town==null||String(row.town||"").toLowerCase()===town.toLowerCase()))return slug;
 }
 return null;
}

// ---- Verification: one candidate, end to end ----
async function venueFacts(placeName:string):Promise<{address:string|null;city:string|null;latitude:number|null;longitude:number|null}|null>{
 const {rows}=await db.query(`select address,city,latitude,longitude from venues
  where btrim(regexp_replace(lower(name),'[^a-z0-9]+',' ','g'))=$1 and (city is not null or address is not null)
  order by (address is not null) desc limit 1`,[normVenueName(placeName)]).catch(()=>({rows:[]}));
 const r=rows[0];if(!r)return null;
 return{address:r.address||null,city:r.city||null,
  latitude:r.latitude==null?null:Number(r.latitude),longitude:r.longitude==null?null:Number(r.longitude)};
}
export type VerifyResult={status:"published"|"draft"|"needs-check"|"rejected"|"failed"|"skipped";slug:string|null;reason:string|null};
/** Verify one candidate against its own site and publish it when it passes.
 *  Never invents a fact: a missing website, category, price or photo lands the
 *  candidate in needs-check (or a draft for a missing photo), never a guess. */
export async function verifyCandidate(candidateId:number):Promise<VerifyResult>{
 const c=await loadCandidate(candidateId);
 if(!c)return{status:"failed",slug:null,reason:"candidate not found"};
 const placeName=(c.placeName||sourcePlaceName(c.sourceName)||c.title).trim();
 if(c.status==="published"){
  const row=(await db.query("select slug from attractions where venue_match=$1 limit 1",[normVenueName(placeName)]).catch(()=>({rows:[]}))).rows[0];
  return{status:"published",slug:row?.slug??placeSlug(placeName),reason:null};
 }
 if(!placeName){await setCandidate(c.id,"needs-check","no place name");return{status:"needs-check",slug:null,reason:"no place name"}}
 const test=passesInclusionTest(placeName,c.title);
 if(!test.ok){await setCandidate(c.id,"rejected",test.reason);return{status:"rejected",slug:null,reason:test.reason}}
 const category=c.category||guessCategory(placeName,c.title);
 if(!category||!isPlaceCategory(category)){await setCandidate(c.id,"needs-check","no category guess",{placeName});return{status:"needs-check",slug:null,reason:"no category guess"}}
 // Town first, so an out-of-area candidate costs no network fetch: it stays
 // 'new' for its own area's run instead of being marked anything final.
 const v=await venueFacts(placeName);
 let town=c.town||v?.city||null;
 if(town&&!/^[A-Za-z .]+, [A-Z]{2}$/.test(town))town=null;
 if(town&&!isPilotTown(town))return{status:"skipped",slug:null,reason:`outside the ${PILOT_AREA} pilot (${town})`};
 if(!town){await setCandidate(c.id,"needs-check","no town on file",{placeName,category});return{status:"needs-check",slug:null,reason:"no town on file"}}
 const website=await resolveWebsite({...c,placeName,town});
 if(!website){await setCandidate(c.id,"needs-check","no website on file",{placeName,town,category});return{status:"needs-check",slug:null,reason:"no website on file"}}
 const fetched=await fetchPage(website);
 if(!fetched.ok){await setCandidate(c.id,"failed",fetched.reason,{placeName,town,website,category});return{status:"failed",slug:null,reason:fetched.reason}}
 const text=pageText(fetched.html);
 const hoursClause=hoursClauseFromText(text);
 let price=adultPriceFromText(text);
 const known=admissionForVenue(placeName);
 if(!price&&known?.priceText){const m=known.priceText.match(/\$([\d,]+(?:\.\d{1,2})?)/);if(m)price=`$${m[1]}`}
 let paid:boolean|null=null;
 if(price)paid=true;
 else if(known)paid=true;
 else if(/\bfree (admission|entry)\b/i.test(text)||/\badmission is free\b/i.test(text))paid=false;
 else if(category==="park"||category==="beach"||category==="display")paid=false;
 if(paid===null){await setCandidate(c.id,"needs-check","charging unknown",{placeName,town,website,category});return{status:"needs-check",slug:null,reason:"charging unknown"}}
 // Address and coordinates: the venue row first, then the geocoders. An
 // address alone satisfies the inclusion test (coordinates are nice-to-have:
 // the browse puts a place with no distance last, never hides it).
 let address=v?.address||null;
 let latitude=v?.latitude??null,longitude=v?.longitude??null;
 if(address&&(latitude==null||longitude==null)){
  const g=await geocodeEvent({id:"",title:placeName,city:town,venue:placeName,date:"",time:"",url:website,source:"places-ingest",category:"",genre:"",desc:"",tags:[],emoji:"",address} as any).catch(()=>null);
  if(g&&Number.isFinite(g.latitude)&&Number.isFinite(g.longitude)){latitude=g.latitude!;longitude=g.longitude!}
 }
 if(!address&&(latitude==null||longitude==null)){
  const p=await venueCoords(placeName,town).catch(()=>null);
  if(p){latitude=p.latitude;longitude=p.longitude}
 }
 if(!address&&latitude==null){await setCandidate(c.id,"needs-check","no address or location on file",{placeName,town,website,category});return{status:"needs-check",slug:null,reason:"no address or location on file"}}
 const slug=await uniqueSlug(placeName,town);
 if(!slug){await setCandidate(c.id,"needs-check","slug collision",{placeName,town,website,category});return{status:"needs-check",slug:null,reason:"slug collision"}}
 // Photo by provenance: the place's own site first (its og:image), then
 // Wikimedia Commons (an image whose title names the place). No photo: draft.
 let photoUrl:string|null=null,imageUrl:string|null=null,photoCredit:string|null=null,photoSource:"own-site"|"commons"|null=null,photoFail="";
 const og=extractOgImage(fetched.html,website);
 if(og){
  const stored=await storeAdminPhotoFromUrl(og);
  if(stored){photoUrl=og;imageUrl=stored;photoCredit=placeName;photoSource="own-site"}
  else photoFail=imagesLib.lastAdminPhotoError||"could not store that photo";
 }
 if(!imageUrl){
  const commons=await commonsPhoto(placeName);
  if(commons){
   const stored=await storeAdminPhotoFromUrl(commons.url);
   if(stored){photoUrl=commons.url;imageUrl=stored;photoCredit=commons.credit;photoSource="commons"}
   else photoFail=imagesLib.lastAdminPhotoError||"could not store that photo";
  }else if(!photoFail)photoFail="no verified photo found (own site and Commons)";
 }
 const published=imageUrl!=null;
 const untilDate=category==="display"?nextJan1():null;
 const saved=await upsertAttraction({slug,name:placeName,town,category,address,latitude,longitude,website,
  summaryLine:buildSummaryLine(hoursClause,price),hoursUrl:website,setting:null,paid,
  description:extractMetaDescription(fetched.html)||"",goodToKnow:null,
  photoUrl,imageUrl,photoCredit,photoSource,status:published?"published":"draft",untilDate,
  photoStatus:published?"stored":`failed: ${photoFail}`,
  venueMatch:normVenueName(placeName),lastChecked:new Date().toISOString().slice(0,10)});
 if(!saved){await setCandidate(c.id,"failed","could not save the place",{placeName,town,website,category});return{status:"failed",slug:null,reason:"could not save the place"}}
 await setCandidate(c.id,published?"published":"draft",published?null:"no verified photo — saved as draft",{placeName,town,website,category});
 return{status:published?"published":"draft",slug,reason:published?null:"no verified photo — saved as draft"};
}
/** Verify the next batch of candidates for one area (new, failed and draft
 *  rows — a draft retries its photo, a failed run retries its website). */
export async function runVerify(area:string,limit=MAX_VERIFY_PER_RUN,budgetMs=240000):Promise<{attempted:number;published:number;drafts:number;needsCheck:number;rejected:number;failed:number;skippedOutOfArea:number;details:VerifyResult[]}>{
 if(area!==PILOT_AREA)throw new Error(`only the ${PILOT_AREA} pilot is wired — ${area} is not an area yet`);
 await ensureSchema();
 const t0=Date.now();
 const rows=(await db.query(`select id from place_candidates where status in ('new','failed','draft')
  order by (town is not null) desc, first_seen limit $1`,[limit*3]).catch(()=>({rows:[]}))).rows;
 const out={attempted:0,published:0,drafts:0,needsCheck:0,rejected:0,failed:0,skippedOutOfArea:0,details:[] as VerifyResult[]};
 for(const r of rows){
  if(out.attempted>=limit||Date.now()-t0>budgetMs)break;
  const res=await verifyCandidate(Number(r.id));
  if(res.status==="skipped"){out.skippedOutOfArea++;continue}
  out.attempted++;
  if(res.status==="published")out.published++;
  else if(res.status==="draft")out.drafts++;
  else if(res.status==="needs-check")out.needsCheck++;
  else if(res.status==="rejected")out.rejected++;
  else out.failed++;
  out.details.push(res);
 }
 return out;
}

// ---- Freshness: change-watch on the extracted hours/price text ----
// Re-fetching a place's own hours page and comparing the extracted summary
// line is the watch: a change updates the line, a blocked site flags the place
// (verify_note) and never drops it, and an unchanged page just refreshes the
// check date. Seasonal displays past their until date come back automatically
// when the guide still lists them — no manual re-confirmation.
export async function reverifyPlaces(area:string,limit=MAX_REVERIFY_PER_RUN,budgetMs=240000):Promise<{checked:number;updated:number;flagged:number;returned:number;details:{slug:string;result:string}[]}>{
 if(area!==PILOT_AREA)throw new Error(`only the ${PILOT_AREA} pilot is wired — ${area} is not an area yet`);
 await ensureSchema();
 const t0=Date.now();
 const today=new Date().toISOString().slice(0,10);
 const out={checked:0,updated:0,flagged:0,returned:0,details:[] as {slug:string;result:string}[]};
 const rows=(await db.query(`select slug,name,town,category,website,summary_line,hours_url,until_date,last_checked from attractions
  where status='published' order by last_checked asc nulls first limit $1`,[limit*2]).catch(()=>({rows:[]}))).rows;
 const seasonal=(await db.query(`select slug,name,town,category,website,summary_line,hours_url,until_date,last_checked from attractions
  where status='published' and category='display' and until_date<current_date`).catch(()=>({rows:[]}))).rows;
 const seen=new Set<string>();
 const work=[...seasonal,...rows].filter((r:any)=>{if(seen.has(String(r.slug)))return false;seen.add(String(r.slug));return true});
 for(const r of work){
  if(out.checked+out.updated+out.flagged+out.returned>=limit||Date.now()-t0>budgetMs)break;
  const slug=String(r.slug),name=String(r.name||""),town=String(r.town||"");
  if(!isPilotTown(town))continue;
  const url=String(r.hours_url||r.website||"");
  const pastSeason=String(r.category||"")==="display"&&r.until_date&&String(r.until_date)<today;
  if(!url){await db.query("update attractions set verify_note=$2,updated_at=now() where slug=$1",["no hours page on file",slug]).catch(()=>{});out.flagged++;out.details.push({slug,result:"flagged: no hours page on file"});continue}
  const fetched=await fetchPage(url);
  if(!fetched.ok){
   await db.query("update attractions set verify_note=$2,updated_at=now() where slug=$1",[fetched.reason,slug]).catch(()=>{});
   out.flagged++;out.details.push({slug,result:`flagged: ${fetched.reason}`});continue;
  }
  const text=pageText(fetched.html);
  if(pastSeason){
   if(tokensMatch(placeNameTokens(name),text)){
    const until=nextJan1();
    await db.query("update attractions set until_date=$2,last_checked=current_date,verify_note=null,updated_at=now() where slug=$1",[until,slug]).catch(()=>{});
    out.returned++;out.details.push({slug,result:`returned next season (until ${until})`});continue;
   }
   await db.query("update attractions set verify_note=$2,updated_at=now() where slug=$1",["display not listed on guide — check",slug]).catch(()=>{});
   out.flagged++;out.details.push({slug,result:"flagged: display not listed on guide"});continue;
  }
  const price=adultPriceFromText(text);
  const fresh=buildSummaryLine(hoursClauseFromText(text),price);
  if(fresh!==String(r.summary_line||"")){
   await db.query("update attractions set summary_line=$2,last_checked=current_date,verify_note=null,updated_at=now() where slug=$1",[fresh,slug]).catch(()=>{});
   out.updated++;out.details.push({slug,result:`updated summary line to "${fresh}"`});
  }else{
   await db.query("update attractions set last_checked=current_date,verify_note=null,updated_at=now() where slug=$1",[slug]).catch(()=>{});
   out.checked++;out.details.push({slug,result:"checked, unchanged"});
  }
 }
 return out;
}

// ---- The run: mine, verify, re-verify, in that order, inside one budget ----
export type PlacesIngestStep="mine"|"verify"|"reverify"|"all";
export type PlacesIngestSummary={ok:true;step:PlacesIngestStep;area:string;trigger:string;mined:number;inserted:number;bySource:{rejected:number;venues:number;admission:number;sources:number};attempted:number;published:number;drafts:number;needsCheck:number;rejected:number;failed:number;skippedOutOfArea:number;reverified:{checked:number;updated:number;flagged:number;returned:number};notes:string[];startedAt:string;finishedAt:string};
export async function runPlacesIngest(step:PlacesIngestStep,area:string,opts?:{limit?:number;budgetMs?:number;trigger?:string}):Promise<PlacesIngestSummary|{ok:false;error:string}>{
 if(area!==PILOT_AREA)return{ok:false,error:`only the ${PILOT_AREA} pilot is wired — ${area} is not an area yet`};
 await ensureSchema();
 const startedAt=new Date().toISOString(),budgetMs=opts?.budgetMs??240000,t0=Date.now();
 const run=await db.query("insert into place_ingest_runs(trigger,step,area) values($1,$2,$3) returning id",[opts?.trigger||"manual",step,area]).catch(()=>({rows:[]}));
 const runId=run.rows[0]?.id?Number(run.rows[0].id):null;
 const left=()=>budgetMs-(Date.now()-t0);
 const summary:PlacesIngestSummary={ok:true,step,area,trigger:opts?.trigger||"manual",mined:0,inserted:0,
  bySource:{rejected:0,venues:0,admission:0,sources:0},attempted:0,published:0,drafts:0,needsCheck:0,rejected:0,failed:0,
  skippedOutOfArea:0,reverified:{checked:0,updated:0,flagged:0,returned:0},notes:[],startedAt,finishedAt:""};
 try{
  if(step==="mine"||step==="all"){
   const m=await mineCandidates(area);
   summary.mined=m.mined;summary.inserted=m.inserted;summary.bySource=m.bySource;
   summary.notes.push(`mined ${m.mined} candidates (${m.inserted} new) from rejected listings (${m.bySource.rejected}), venues (${m.bySource.venues}), admission seed (${m.bySource.admission}) and registry sources (${m.bySource.sources})`);
  }
  if((step==="verify"||step==="all")&&left()>10000){
   const v=await runVerify(area,opts?.limit??MAX_VERIFY_PER_RUN,left());
   summary.attempted=v.attempted;summary.published=v.published;summary.drafts=v.drafts;summary.needsCheck=v.needsCheck;
   summary.rejected=v.rejected;summary.failed=v.failed;summary.skippedOutOfArea=v.skippedOutOfArea;
   summary.notes.push(`verified ${v.attempted}: ${v.published} published, ${v.drafts} drafts (no photo), ${v.needsCheck} need checking, ${v.rejected} rejected, ${v.failed} failed, ${v.skippedOutOfArea} out of area`);
  }
  if((step==="reverify"||step==="all")&&left()>10000){
   const r=await reverifyPlaces(area,MAX_REVERIFY_PER_RUN,left());
   summary.reverified=r;
   summary.notes.push(`re-verified ${r.checked+r.updated+r.flagged+r.returned}: ${r.updated} summary lines updated, ${r.returned} seasonal displays returned, ${r.flagged} flagged for checking`);
  }
 }catch(e:any){
  summary.notes.push(`run stopped early: ${String(e?.message||e).slice(0,200)}`);
 }
 summary.finishedAt=new Date().toISOString();
 if(runId!=null)await db.query("update place_ingest_runs set mined=$2,verified=$3,published=$4,failed=$5,notes=$6,finished_at=now() where id=$1",
  [runId,summary.mined,summary.attempted,summary.published,summary.failed,summary.notes.join(" | ")]).catch(()=>{});
 return summary;
}
