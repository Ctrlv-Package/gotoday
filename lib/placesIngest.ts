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
// that places itself at the place) plus fetch validation — never a stock
// substitute, never an Instagram CDN link. The rules are strict because nobody
// checks each photo by hand: an own-site share image that reads as a promo
// (banner, flyer, "tickets on sale") is rejected, and a Commons image must
// name the town (or Florida) in its own description/categories, or carry
// coordinates in the area — a same-named place in another state never passes.
// A place publishes only with a stored photo; photo-less places are drafts,
// never in browse. No fact is invented: hours, price and free/paid come only
// from the place's own page (its hours/tickets page when it has one), stated
// clearly — a place whose hours or charging can't be read waits in
// needs-check. A place that is already published is curated: the pipeline
// never rewrites its name, town, category, summary or status, and the
// freshness re-check only FLAGS a changed summary (verify_note) instead of
// overwriting it. Seasonal displays carry a season window (Nov 1 – Jan 1):
// outside it they sit as drafts, and the re-check readies an ended display
// for the next season instead of bringing it back for the whole year.
// A blocked or unreachable site flags the place for checking (verify_note) —
// it never drops it. Runs are scheduled daily (see app/api/places-ingest and
// vercel.json) and mutually exclusive (one open run in place_ingest_runs).
// Pilot first: South Florida tri-county only. Other areas come later, one at a time.
import {db} from "./db";
import {ensureSchema} from "./schema";
import {storeAdminPhotoFromUrl} from "./images";
import * as imagesLib from "./images";
import {fetchRetry} from "./http";
import {decodeEntities} from "./html";
import {isAttractionSlug,normVenueName,PLACE_CATEGORIES,parseHours,dateToYmd} from "./attractionsPure";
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
 for(const k of Object.keys(CITY_COORDS)){
  if(k.split(",")[0].trim().toLowerCase()!==city)continue;
  const v=CITY_COORDS[k];return{latitude:v[0],longitude:v[1]};
 }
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
 [/farm|ranch|orchard|u-pick|berry picking|pumpkin patch/i,"farm"],
 [/beach|shore|oceanfront/i,"beach"],
 [/water ?park|waterpark|splash|aquatic|theme park|amusement park|roller coaster|coaster/i,"water"],
 [/park|nature|preserve|trail|wetland|everglades|sanctuary|lagoon|riverwalk|boardwalk|state park/i,"park"],
];
export function guessCategory(placeName:string,title:string):string|null{
 const hay=`${placeName||""} ${title||""}`;
 // Indoor play that fits none of the 8 categories waits for one instead of
 // publishing under a wrong one: a trampoline park is not a water park, and
 // it is not a nature park either. (And a "grove" in a name is a
 // neighbourhood as often as a farm — Coconut Grove is not a farm — so
 // "grove" alone no longer guesses farm.)
 if(/\b(trampoline|bowling|arcade|laser tag|escape room|mini golf|putt[- ]putt)\b/i.test(hay))return null;
 for(const pair of CATEGORY_WORDS)if(pair[0].test(hay))return pair[1];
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
 // Open access with no clock times ("Open daily", "Dawn to dusk", "Open
 // 24 hours") is still a verifiable hours statement: the page says when the
 // place is open, just not in digits.
 for(const line of lines){
  if(line.length>200||/\$/.test(line))continue;
  if(/\bopen\b[^.]{0,50}\b(24 hours|daily|every day|dawn|sunrise)\b/i.test(line)||/\b(dawn to dusk|sunrise to sunset|open year[- ]round)\b/i.test(line))return clean(line);
 }
 return null;
}
/** A money amount as pages write it: "30", "24.95", "1,250" — commas only as
 *  thousands separators, so the comma in "Adults $30, children $26" is NOT
 *  part of the price (the old [\d,]+ read "$30," with the comma attached). */
export const PRICE_AMOUNT="\\d{1,3}(?:,\\d{3})*(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?";
/** The admission price a page states, or null. The number must be tied to an
 *  admission word — the first "from $X" on a homepage is usually something
 *  else ("Parties from $299", "Gift cards from $25", "Rentals from $500",
 *  "Membership from $50/year"), and none of those is admission. A bare
 *  "from $X" with no admission word nearby doesn't count either. */
export function adultPriceFromText(text:string):string|null{
 const t=String(text||"");
 // An admission word tied to the number, on either side: "Adults $30",
 // "Admission: $20", "Admission is $20", "$24 adult", "$24 general admission".
 const wordFirst=t.match(new RegExp(`(?:adults?|general admission|admission|entry|tickets?)\\s*(?:is|:|—|–|-)?\\s*\\$(${PRICE_AMOUNT})`,"i"));
 if(wordFirst)return `$${wordFirst[1]}`;
 const wordAfter=t.match(new RegExp(`\\$(${PRICE_AMOUNT})\\s*(?:per\\s+)?(?:adults?|general admission)`,"i"));
 if(wordAfter)return `$${wordAfter[1]}`;
 // "Admission from $24.95" / "Tickets from $15": the word before "from" must
 // be an admission word.
 const from=t.match(new RegExp(`(?:general admission|admission|tickets?|entry)\\s+from\\s*\\$(${PRICE_AMOUNT})`,"i"));
 if(from)return `$${from[1]}`;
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
 *  uses: a site-wide share graphic is not the place's photo), when it reads as
 *  promotional art (a "Tickets on sale!" banner, an event flyer, a sale promo —
 *  nobody checks these by hand, so the rule has to catch them), or when the
 *  page declares an extreme banner shape (wider than about 3:1) for it. */
export function extractOgImage(html:string,baseUrl:string):string|null{
 const h=String(html||"");
 const img=h.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i)?.[1]
  ||h.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i)?.[1];
 if(!img)return null;
 if(/logo|icon|favicon|avatar|seal|crest/i.test(img))return null;
 if(/banner|flyer|poster|promo|sale|discount|coupon|special[-_ ]?offer|tickets?[-_ ]?on[-_ ]?sale|now[-_ ]?open|grand[-_ ]?opening/i.test(img))return null;
 const w=Number(h.match(/<meta[^>]+property=["']og:image:width["'][^>]+content=["'](\d+)["']/i)?.[1]||0);
 const ht=Number(h.match(/<meta[^>]+property=["']og:image:height["'][^>]+content=["'](\d+)["']/i)?.[1]||0);
 if(w>0&&ht>0&&w/ht>3.2)return null;
 try{const u=new URL(img,baseUrl);return u.protocol==="http:"||u.protocol==="https:"?u.toString():null}catch{return null}
}
/** A page's own summary (og:description, else meta description), capped.
 *  Marketing copy ("Buy tickets now!") is not a description of the place —
 *  it is rejected here, so a place never publishes an ad as its description. */
export function extractMetaDescription(html:string):string|null{
 const h=String(html||"");
 const d=h.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)/i)?.[1]
  ||h.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i)?.[1]
  ||h.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/i)?.[1];
 if(!d)return null;
 const clean=decodeEntities(d).replace(/\s+/g," ").trim();
 if(!clean||/\b(buy tickets|book now|click here|sign up|subscribe|shop now|order now|limited time|% off|sale ends|get tickets)\b/i.test(clean))return null;
 return clean.slice(0,300)||null;
}
/** The place's description: its meta description when that's a real
 *  description, else the first substantial line of its own page text (a real
 *  sentence about the place — not a price, not hours, not a call to action),
 *  else "". An empty description beats a marketing blurb. */
export function descriptionFromPage(html:string,text:string):string{
 const meta=extractMetaDescription(html);
 if(meta)return meta;
 for(const line of String(text||"").split("\n")){
  const l=line.trim();
  if(l.length<60||l.length>300)continue;
  if(/\$|\b(buy|book now|tickets|sign up|subscribe|click)\b/i.test(l))continue;
  if(parseHours(l))continue;
  return l.slice(0,300);
 }
 return "";
}
/** The page's own hours/tickets link ("Hours", "Plan your visit", "Tickets",
 *  "Admission") resolved to an absolute URL, or null. Hours and prices are
 *  read from THAT page when a site has one — the homepage's first numbers are
 *  usually parties and gift cards, and the re-check watches the hours page. */
export function extractHoursLink(html:string,baseUrl:string):string|null{
 const h=String(html||"");
 const re=/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
 let m:RegExpExecArray|null;
 while((m=re.exec(h))!==null){
  const href=m[1];
  const label=decodeEntities(m[2].replace(/<[^>]+>/g," ")).replace(/\s+/g," ").trim();
  if(!/hours|plan your visit|visitor info|tickets|admission/i.test(`${href} ${label}`))continue;
  try{const u=new URL(href,baseUrl);if(u.protocol==="http:"||u.protocol==="https:")return u.toString()}catch{/* not a usable link */}
 }
 return null;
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
/** The seasonal window (Nov 1 – Jan 1) a date belongs to: inside the season,
 *  that season's window; outside it, the NEXT season's — a display verified in
 *  June is readied for the coming November, never published for the summer.
 *  A display shows only inside its window (see seasonState). */
export function seasonWindow(from=new Date()):{start:string;until:string}{
 const y=from.getFullYear(),mo=from.getMonth(),d=from.getDate();
 const inSeason=mo===10||mo===11||(mo===0&&d===1);
 const startYear=inSeason?(mo===0?y-1:y):y;
 return{start:`${startYear}-11-01`,until:`${startYear+1}-01-01`};
}
/** Where a "YYYY-MM-DD" date falls against a seasonal window. */
export function seasonState(today:string,start:string|null,until:string|null):"before"|"in"|"after"|"none"{
 if(!start||!until)return"none";
 if(today<start)return"before";
 if(today>until)return"after";
 return"in";
}
/** The publish decision (pure — the whole matrix in one place): a place
 *  publishes only with verified hours, a known charging answer and a stored
 *  photo, and a display only inside its season. Missing hours or an unknown
 *  charging answer wait in needs-check (never a "Hours not published" page,
 *  never a guessed Free); a missing photo or an out-of-season display is a
 *  draft. */
export function publishGate(o:{hoursClause:string|null;paid:boolean|null;hasPhoto:boolean;isDisplay:boolean;inSeason:boolean}):{status:"published"|"draft"|"needs-check";reason:string|null}{
 if(!o.hoursClause)return{status:"needs-check",reason:"no hours found on the place's site"};
 if(o.paid===null)return{status:"needs-check",reason:"charging unknown"};
 if(!o.hasPhoto)return{status:"draft",reason:"no verified photo — saved as draft"};
 if(o.isDisplay&&!o.inSeason)return{status:"draft",reason:"outside its season — saved as draft"};
 return{status:"published",reason:null};
}
/** The change-watch decision (pure): the re-check NEVER overwrites a stored
 *  summary. An unchanged page just refreshes the check date; a page that now
 *  reads differently — or whose hours stopped reading at all — flags the
 *  place for the admin list instead. */
export function reverifyDecision(stored:string|null,fresh:string|null):{action:"unchanged"}|{action:"flag";note:string}{
 const s=String(stored||""),f=String(fresh||"");
 if(f===s)return{action:"unchanged"};
 if(!f||f.startsWith("Hours not published"))return{action:"flag",note:"the place's page no longer shows readable hours — check it"};
 return{action:"flag",note:`summary may have changed — the page now reads "${f.slice(0,120)}"`};
}
/** The Commons location check (pure): a Commons file counts as THIS place
 *  only when it places itself here — its coordinates land in the pilot area,
 *  or its title/description/categories name the town (or Florida). A
 *  same-named place in another state ("Holiday Park" in Pennsylvania) fails:
 *  title words alone never prove a photo shows the place. */
export function commonsLocationOk(town:string|null,haystack:string,coords:{lat:number;lon:number}|null):boolean{
 if(coords){const tc=townCoords(String(town||""));if(tc)return milesBetween(tc.latitude,tc.longitude,coords.lat,coords.lon)<=PILOT_RADIUS_MI}
 const hay=String(haystack||"").toLowerCase();
 const city=String(town||"").split(",")[0].trim().toLowerCase();
 if(city&&hay.includes(city))return true;
 return /\bflorida\b/.test(hay);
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
 // 2. Venue data, South Florida first: pick the pilot towns out of the venue
 //    table, THEN take the top venues inside them. Taking the site-wide top 60
 //    first and filtering after would fill the list with libraries and
 //    northern venues and leave almost nothing local.
 const cityRows=(await db.query(`select v.city as city
  from venues v join events e on e.venue_id=v.id
  where e.status='active' and e.local_date>=current_date-90 and e.local_date<=current_date+30
   and v.city is not null
  group by v.city`).catch(()=>({rows:[]}))).rows;
 const pilotCities=cityRows.map((r:any)=>String(r.city||"")).filter((c:string)=>!!c&&isPilotTown(c));
 const venues=pilotCities.length?(await db.query(`select v.name, v.address, v.city, v.latitude, v.longitude, count(*)::int as n
  from venues v join events e on e.venue_id=v.id
  where e.status='active' and e.local_date>=current_date-90 and e.local_date<=current_date+30
   and v.city=any($1)
  group by v.name, v.address, v.city, v.latitude, v.longitude order by n desc limit 60`,[pilotCities]).catch(()=>({rows:[]}))).rows:[];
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
// Wikimedia Commons: an image that names the place AND places itself there.
// The API needs a User-Agent or it 403s; the credit comes from the file's
// artist field. The place's name may be named in the file's title OR its
// description/categories (a butterfly photo's title is the species, not the
// park — its description says where it was taken), and the location check
// (commonsLocationOk) must pass: the file's own words name the town or
// Florida, or its coordinates land in the pilot area.
async function commonsPhoto(placeName:string,town:string|null):Promise<{url:string;credit:string}|null>{
 try{
  const u=new URL("https://commons.wikimedia.org/w/api.php");
  u.searchParams.set("action","query");u.searchParams.set("format","json");
  u.searchParams.set("generator","search");u.searchParams.set("gsrsearch",placeName);
  u.searchParams.set("gsrnamespace","6");u.searchParams.set("gsrlimit","10");
  u.searchParams.set("prop","imageinfo|coordinates");u.searchParams.set("iiprop","url|extmetadata");u.searchParams.set("iiurlwidth","960");
  u.searchParams.set("coprimary","primary");
  const r=await fetchRetry(u.toString(),{headers:UA,cache:"no-store"},2,15000);
  if(!r.ok)return null;
  const j:any=await r.json().catch(()=>null);
  const pagesById=j?.query?.pages||{};
  const pages:any[]=[];
  for(const k of Object.keys(pagesById))pages.push(pagesById[k]);
  const tokens=placeNameTokens(placeName);
  for(const p of pages){
   const title=String(p?.title||"");
   const info=p?.imageinfo?.[0];const thumb=String(info?.thumburl||info?.url||"");
   if(!/^https?:/.test(thumb))continue;
   const meta=info?.extmetadata||{};
   const desc=String(meta?.ImageDescription?.value||"").replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim();
   const cats=String(meta?.Categories?.value||"").replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim();
   const haystack=`${title} ${desc} ${cats}`;
   if(!tokensMatch(tokens,haystack))continue;
   const coord=p?.coordinates?.[0];
   const coords=coord&&Number.isFinite(Number(coord.lat))&&Number.isFinite(Number(coord.lon))?{lat:Number(coord.lat),lon:Number(coord.lon)}:null;
   if(!commonsLocationOk(town,haystack,coords))continue;
   const artist=String(meta?.Artist?.value||"").replace(/<[^>]+>/g,"").replace(/\s+/g," ").trim();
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
// published row is curated and protected in the SQL itself: its name, town,
// category, website, summary, hours link, paid, status and season are kept,
// whatever the pipeline computed — only a draft absorbs new values. A stored
// photo is never replaced by a failed fetch (the coalesces).
async function upsertAttraction(a:{slug:string;name:string;town:string;category:string;address:string|null;latitude:number|null;longitude:number|null;website:string;summaryLine:string;hoursUrl:string;setting:null;paid:boolean;description:string;goodToKnow:null;photoUrl:string|null;imageUrl:string|null;photoCredit:string|null;photoSource:string|null;status:"draft"|"published";untilDate:string|null;seasonStart:string|null;photoStatus:string|null;venueMatch:string;lastChecked:string}):Promise<string|null>{
 const saved=await db.query(`insert into attractions(slug,name,town,category,address,latitude,longitude,website,summary_line,hours_url,setting,paid,description,good_to_know,photo_url,image_url,photo_credit,photo_source,status,until_date,season_start,photo_status,venue_match,last_checked)
  values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
  on conflict(slug) do update set
   name=case when attractions.status='published' then attractions.name else excluded.name end,
   town=case when attractions.status='published' then attractions.town else excluded.town end,
   category=case when attractions.status='published' then attractions.category else excluded.category end,
   address=coalesce(excluded.address,attractions.address),
   latitude=coalesce(excluded.latitude,attractions.latitude),longitude=coalesce(excluded.longitude,attractions.longitude),
   website=case when attractions.status='published' then attractions.website else excluded.website end,
   summary_line=case when attractions.status='published' then attractions.summary_line else excluded.summary_line end,
   hours_url=case when attractions.status='published' then attractions.hours_url else excluded.hours_url end,
   paid=case when attractions.status='published' then attractions.paid else excluded.paid end,
   description=coalesce(nullif(excluded.description,''),attractions.description),
   photo_url=coalesce(excluded.photo_url,attractions.photo_url),
   image_url=coalesce(excluded.image_url,attractions.image_url),
   photo_credit=coalesce(excluded.photo_credit,attractions.photo_credit),
   photo_source=coalesce(excluded.photo_source,attractions.photo_source),
   status=case when attractions.status='published' then attractions.status else excluded.status end,
   until_date=case when attractions.status='published' then attractions.until_date else excluded.until_date end,
   season_start=case when attractions.status='published' then attractions.season_start else excluded.season_start end,
   photo_status=case when excluded.image_url is not null then 'stored' when excluded.photo_status is not null then excluded.photo_status else attractions.photo_status end,
   venue_match=excluded.venue_match,last_checked=excluded.last_checked,updated_at=now()
  returning slug`,[a.slug,a.name,a.town,a.category,a.address,a.latitude,a.longitude,a.website,a.summaryLine,a.hoursUrl,a.setting,
   a.paid,a.description,a.goodToKnow,a.photoUrl,a.imageUrl,a.photoCredit,a.photoSource,a.status,a.untilDate,a.seasonStart,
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
 *  Never invents a fact: no website, no category, no readable hours or an
 *  unknown charging answer land the candidate in needs-check; a missing photo
 *  (or a display outside its season) is a draft — never a guess. A place that
 *  is already published is left completely unchanged. */
export async function verifyCandidate(candidateId:number):Promise<VerifyResult>{
 const c=await loadCandidate(candidateId);
 if(!c)return{status:"failed",slug:null,reason:"candidate not found"};
 const placeName=(c.placeName||sourcePlaceName(c.sourceName)||c.title).trim();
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
 // A place that is already published is curated: the pipeline never rewrites
 // it. It is checked before any fetch, so a bad day on its site — a failed
 // page, a failed photo — costs it nothing: no field changes, no status
 // change, only the check date moves.
 const match=normVenueName(placeName);
 const live=(await db.query("select slug from attractions where venue_match=$1 and status='published' limit 1",[match]).catch(()=>({rows:[]}))).rows[0];
 if(live){
  await db.query("update attractions set last_checked=current_date,updated_at=now() where slug=$1",[String(live.slug)]).catch(()=>{});
  await setCandidate(c.id,"published",null,{placeName,town,category});
  return{status:"published",slug:String(live.slug),reason:"already published — left unchanged"};
 }
 const website=await resolveWebsite({...c,placeName,town});
 if(!website){await setCandidate(c.id,"needs-check","no website on file",{placeName,town,category});return{status:"needs-check",slug:null,reason:"no website on file"}}
 const fetched=await fetchPage(website);
 if(!fetched.ok){await setCandidate(c.id,"failed",fetched.reason,{placeName,town,website,category});return{status:"failed",slug:null,reason:fetched.reason}}
 // Hours and price are read from the place's hours/tickets page when it has
 // one; the homepage is the fallback. (The homepage's first numbers are
 // usually parties and gift cards — see adultPriceFromText.)
 const hoursLink=extractHoursLink(fetched.html,website);
 let text=pageText(fetched.html);
 if(hoursLink&&hoursLink!==website){
  const hf=await fetchPage(hoursLink);
  if(hf.ok)text=pageText(hf.html);
 }
 const hoursUrl=hoursLink||website;
 const hoursClause=hoursClauseFromText(text);
 // No readable hours, no publish: the place waits in needs-check instead of
 // going live with a "Hours not published" line.
 if(!hoursClause){await setCandidate(c.id,"needs-check","no hours found on the place's site",{placeName,town,website,category});return{status:"needs-check",slug:null,reason:"no hours found on the place's site"}}
 let price=adultPriceFromText(text);
 const known=admissionForVenue(placeName);
 if(!price&&known?.priceText){const m=known.priceText.match(new RegExp(`\\$(${PRICE_AMOUNT})`));if(m)price=`$${m[1]}`}
 let paid:boolean|null=null;
 if(price)paid=true;
 else if(known)paid=true;
 else if(/\bfree (admission|entry)\b/i.test(text)||/\badmission is free\b/i.test(text)||/\bno (admission|entry) (fee|charge)\b/i.test(text))paid=false;
 // Charging is never guessed from the category: a state park charges per
 // car, a beach may charge to park, a display may charge to walk through.
 // Unknown charging waits in needs-check.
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
 // Photo by provenance, under the strict rules (see the header): the place's
 // own site first (its og:image, promos rejected), then Wikimedia Commons
 // (an image that names the place AND places itself in its town/area).
 // No photo passes: the place is a draft, never in browse.
 let photoUrl:string|null=null,imageUrl:string|null=null,photoCredit:string|null=null,photoSource:"own-site"|"commons"|null=null,photoFail="";
 const og=extractOgImage(fetched.html,website);
 if(og){
  const stored=await storeAdminPhotoFromUrl(og);
  if(stored){photoUrl=og;imageUrl=stored;photoCredit=placeName;photoSource="own-site"}
  else photoFail=imagesLib.lastAdminPhotoError||"could not store that photo";
 }
 if(!imageUrl){
  const commons=await commonsPhoto(placeName,town);
  if(commons){
   const stored=await storeAdminPhotoFromUrl(commons.url);
   if(stored){photoUrl=commons.url;imageUrl=stored;photoCredit=commons.credit;photoSource="commons"}
   else photoFail=imagesLib.lastAdminPhotoError||"could not store that photo";
  }else if(!photoFail)photoFail="no verified photo found (own site and Commons)";
 }
 // A draft that already holds a stored photo keeps it: a failed re-download
 // today must not strip the photo (or, via the gate, the place) — the stored
 // photo still counts.
 if(!imageUrl){
  const existing=(await db.query("select photo_url,image_url,photo_credit,photo_source from attractions where slug=$1",[slug]).catch(()=>({rows:[]}))).rows[0];
  if(existing?.image_url){photoUrl=existing.photo_url??null;imageUrl=String(existing.image_url);photoCredit=existing.photo_credit??null;photoSource=(existing.photo_source as "own-site"|"commons"|null)??null;photoFail=""}
 }
 const win=category==="display"?seasonWindow():null;
 const today=new Date().toISOString().slice(0,10);
 const gate=publishGate({hoursClause,paid,hasPhoto:imageUrl!=null,isDisplay:category==="display",inSeason:!win||(today>=win.start&&today<=win.until)});
 const saved=await upsertAttraction({slug,name:placeName,town,category,address,latitude,longitude,website,
  summaryLine:buildSummaryLine(hoursClause,price),hoursUrl,setting:null,paid,
  description:descriptionFromPage(fetched.html,pageText(fetched.html)),goodToKnow:null,
  photoUrl,imageUrl,photoCredit,photoSource,status:gate.status==="published"?"published":"draft",
  untilDate:win?win.until:null,seasonStart:win?win.start:null,
  photoStatus:imageUrl?"stored":`failed: ${photoFail}`,
  venueMatch:match,lastChecked:today});
 if(!saved){await setCandidate(c.id,"failed","could not save the place",{placeName,town,website,category});return{status:"failed",slug:null,reason:"could not save the place"}}
 await setCandidate(c.id,gate.status,gate.reason,{placeName,town,website,category});
 return{status:gate.status,slug,reason:gate.reason};
}
/** Verify the next batch of candidates for one area (new, failed and draft
 *  rows — a draft retries its photo, a failed run retries its website). New
 *  leads go first; retries follow in least-recently-touched order, so a batch
 *  of stubborn failures can't starve fresh candidates run after run. */
export async function runVerify(area:string,limit=MAX_VERIFY_PER_RUN,budgetMs=240000):Promise<{attempted:number;published:number;drafts:number;needsCheck:number;rejected:number;failed:number;skippedOutOfArea:number;details:VerifyResult[]}>{
 if(area!==PILOT_AREA)throw new Error(`only the ${PILOT_AREA} pilot is wired — ${area} is not an area yet`);
 await ensureSchema();
 const t0=Date.now();
 const rows=(await db.query(`select id from place_candidates where status in ('new','failed','draft')
  order by (status='new') desc, updated_at asc, first_seen asc limit $1`,[limit*5]).catch(()=>({rows:[]}))).rows;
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
// line is the watch — but the watch only FLAGS: a changed (or newly
// unreadable) page sets verify_note for the admin list, it never overwrites
// the stored summary, and a blocked site flags the place and never drops it.
// An unchanged page just refreshes the check date. Seasonal displays follow
// their window (Nov 1 – Jan 1): one whose season has ended is readied for
// the NEXT season as a draft when its page still lists it (never brought
// back for the whole year), and a draft whose season has started publishes
// again when its page still lists it — no manual re-confirmation either way.
const ymdOf=(v:unknown):string|null=>{const s=dateToYmd(v);return s&&/^\d{4}-\d{2}-\d{2}/.test(s)?s.slice(0,10):null};
export async function reverifyPlaces(area:string,limit=MAX_REVERIFY_PER_RUN,budgetMs=240000):Promise<{checked:number;updated:number;flagged:number;returned:number;details:{slug:string;result:string}[]}>{
 if(area!==PILOT_AREA)throw new Error(`only the ${PILOT_AREA} pilot is wired — ${area} is not an area yet`);
 await ensureSchema();
 const t0=Date.now();
 const today=new Date().toISOString().slice(0,10);
 const out={checked:0,updated:0,flagged:0,returned:0,details:[] as {slug:string;result:string}[]};
 const displays=(await db.query(`select slug,name,town,category,website,summary_line,hours_url,until_date,season_start,status from attractions
  where category='display'`).catch(()=>({rows:[]}))).rows;
 const rows=(await db.query(`select slug,name,town,category,website,summary_line,hours_url,until_date,season_start,status from attractions
  where status='published' and category<>'display' order by last_checked asc nulls first limit $1`,[limit*2]).catch(()=>({rows:[]}))).rows;
 const seen=new Set<string>();
 const work=[...displays,...rows].filter((r:any)=>{if(seen.has(String(r.slug)))return false;seen.add(String(r.slug));return true});
 const flag=async(slug:string,note:string)=>{
  await db.query("update attractions set verify_note=$2,last_checked=current_date,updated_at=now() where slug=$1",[slug,note]).catch(()=>{});
  out.flagged++;out.details.push({slug,result:`flagged: ${note}`});
 };
 for(const r of work){
  if(out.checked+out.updated+out.flagged+out.returned>=limit||Date.now()-t0>budgetMs)break;
  const slug=String(r.slug),name=String(r.name||""),town=String(r.town||"");
  if(!isPilotTown(town))continue;
  const url=String(r.hours_url||r.website||"");
  const isDisplay=String(r.category||"")==="display";
  const until=ymdOf(r.until_date);
  const start=ymdOf(r.season_start)||(until?`${Number(until.slice(0,4))-1}-11-01`:null);
  const state=isDisplay?seasonState(today,start,until):"in";
  if(isDisplay&&state==="before")continue; // not its season yet — nothing to check
  if(isDisplay&&state==="none")continue;   // no season on file — leave it alone
  if(isDisplay&&state==="after"){
   // The season has ended. If the display's page still lists it, ready it
   // for the next season AS A DRAFT with the next window — the old code
   // reset the end date to next Jan 1 and left it published, which put a
   // Christmas display back in browse for the whole year.
   if(!url){await flag(slug,"no hours page on file");continue}
   const fetched=await fetchPage(url);
   if(!fetched.ok){await flag(slug,fetched.reason);continue}
   if(tokensMatch(placeNameTokens(name),pageText(fetched.html))){
    const win=seasonWindow();
    await db.query("update attractions set season_start=$2,until_date=$3,status='draft',last_checked=current_date,verify_note=null,updated_at=now() where slug=$1",[slug,win.start,win.until]).catch(()=>{});
    out.returned++;out.details.push({slug,result:`season over — readied for next season (from ${win.start}) as a draft`});continue;
   }
   await flag(slug,"display not listed on its page — check");continue;
  }
  if(isDisplay&&state==="in"&&String(r.status)!=="published"){
   // Its season has started: publish it again when its page still lists it.
   if(!url){await flag(slug,"no hours page on file");continue}
   const fetched=await fetchPage(url);
   if(!fetched.ok){await flag(slug,fetched.reason);continue}
   if(tokensMatch(placeNameTokens(name),pageText(fetched.html))){
    await db.query("update attractions set status='published',last_checked=current_date,verify_note=null,updated_at=now() where slug=$1",[slug]).catch(()=>{});
    out.returned++;out.details.push({slug,result:"returned for the season"});continue;
   }
   await flag(slug,"display not listed on its page — check");continue;
  }
  if(String(r.status)!=="published")continue;
  if(!url){await flag(slug,"no hours page on file");continue}
  const fetched=await fetchPage(url);
  if(!fetched.ok){await flag(slug,fetched.reason);continue}
  const text=pageText(fetched.html);
  const fresh=buildSummaryLine(hoursClauseFromText(text),adultPriceFromText(text));
  const d=reverifyDecision(r.summary_line,fresh);
  if(d.action==="unchanged"){
   await db.query("update attractions set last_checked=current_date,verify_note=null,updated_at=now() where slug=$1",[slug]).catch(()=>{});
   out.checked++;out.details.push({slug,result:"checked, unchanged"});
  }else{
   await flag(slug,d.note);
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
 // One run at a time: two runs starting together must not verify (and write)
 // the same places at once. A stale open run (a crashed invocation) is
 // closed first; then this run's row goes in under the unique partial index
 // on place_ingest_runs that allows only ONE open run — a second starter
 // fails the insert and gets a clear answer instead of a second writer.
 await db.query("update place_ingest_runs set finished_at=now(),notes=coalesce(notes,'')||' [closed: stale run]' where finished_at is null and started_at<now()-interval '15 minutes'").catch(()=>{});
 let runId:number|null=null;
 try{
  const run=await db.query("insert into place_ingest_runs(trigger,step,area) values($1,$2,$3) returning id",[opts?.trigger||"manual",step,area]);
  runId=run.rows[0]?.id?Number(run.rows[0].id):null;
 }catch(e:any){
  if(e?.code==="23505")return{ok:false,error:"a places ingestion run is already in progress — wait for it to finish"};
  return{ok:false,error:`could not start the run (${String(e?.message||e).slice(0,120)})`};
 }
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
   summary.notes.push(`re-verified ${r.checked+r.updated+r.flagged+r.returned}: ${r.checked} unchanged, ${r.flagged} flagged for checking (summaries are never overwritten), ${r.returned} seasonal displays cycled`);
  }
 }catch(e:any){
  summary.notes.push(`run stopped early: ${String(e?.message||e).slice(0,200)}`);
 }
 summary.finishedAt=new Date().toISOString();
 if(runId!=null)await db.query("update place_ingest_runs set mined=$2,verified=$3,published=$4,failed=$5,notes=$6,finished_at=now() where id=$1",
  [runId,summary.mined,summary.attempted,summary.published,summary.failed,summary.notes.join(" | ")]).catch(()=>{});
 return summary;
}
