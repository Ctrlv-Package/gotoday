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
// A photo is verified by provenance plus fetch validation — never a stock
// substitute, never an Instagram CDN link. Wikimedia Commons is tried FIRST:
// a photo with a checked location is better evidence than a site's share
// image. A Commons image passes only when it places itself at the place
// itself — its coordinates within a couple of miles of the place, or its own
// description/categories naming the place's actual town (no state-level
// fallback: "Florida" alone proves nothing — Holiday, FL is a town 200 miles
// away, and a same-named place in another state never passes). The place's
// own site is the backup: its share image must not read as a promo (banner,
// flyer, "tickets on sale" — by file name) and its MEASURED shape must not
// be a banner either, because most pages never declare the size and a promo
// saved as home-hero.jpg passes every name check.
// A place publishes only with a stored photo; photo-less places are drafts,
// never in browse. No fact is invented: hours, price and free/paid come only
// from the place's own page (its hours/tickets page when it has one), stated
// clearly — a place whose hours can't be read waits in needs-check.
// Charging that can't be read no longer waits (Dec 30, 2026): the place
// publishes as Free with the assumed-Free warning events use
// (attractions.free_assumed) — the reader is told no price information was
// found; a price itself is still never guessed. A place that is already
// published is curated: the pipeline
// never rewrites its name, town, category, summary or status, and the
// freshness re-check only FLAGS a change (verify_note) instead of
// overwriting anything. The flag decision compares each new guessed reading
// against the LAST GUESSED reading (attractions.last_reading) — never
// against the stored summary, which for the hand-written places would never
// match a guess word for word and would flag them all, forever; the first
// re-check just saves the baseline reading. A flag persists until an admin
// clears it or the stored summary is actually updated, and flagging never
// advances the place's check date. Seasonal displays carry a season
// window (Nov 1 – Jan 1): outside it they sit as drafts, the re-check
// readies an ended display for the next season instead of bringing it back
// for the whole year, and a display returns only when its page shows THIS
// season's year or dates — pages and guide articles stay up for years, so a
// name alone would resurrect homes that quit.
// A blocked or unreachable site flags the place for checking (verify_note) —
// it never drops it. Runs are scheduled daily from the Hetzner box (a
// crontab curl of app/api/places-ingest — see that route; since the Dec 27,
// 2026 cutover the live database is on the box, so a Vercel cron would run
// against the wrong database) and are mutually exclusive (one open run in
// place_ingest_runs).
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
// civic buildings and schools (not public attractions), program-like
// titles (a class or workshop is an event, not a place), library branches
// whose names never say "library" ("Davie/Cooper City Branch" — the branch
// suffix is the tell), and aggregator/listing sites (an events guide is a
// source, not a place: its city pages name no place at all).
const PROGRAM_WORDS=/\b(class|classes|workshop|storytime|story time|program|programme|meeting|lecture|seminar|tryout|audition|registration|sign[- ]up|orientation|tour(?!ism))\b/i;
const CIVIC=/^(city|town|village)\s+of\b/i;
const CIVIC_BUILDING=/\b(city hall|town hall|county (courthouse|administration|center)|school|elementary|middle school|high school)\b/i;
// A name ENDING in "Branch" is a library branch in the venue data this
// pipeline mines (Broward and Miami-Dade name their branches so); a name
// that merely starts with the word ("Branch Brook Park") is a place.
const LIBRARY_BRANCH=/\bbranch(\s+library)?\s*$/i;
// Listing sites and event guides: when a rejected listing is mined by
// source, the brand IS the candidate name — and the brand is not a place.
const AGGREGATOR_NAME=/\b(all\s?events|mommy\s?poppins|funday\s?finder|noelly|eventbrite|songkick|bandsintown|stubhub|seatgeek|vivid\s?seats)\b/i;
// A listicle/listing page's title ("Events in Miami", "Things to do in
// Miami this weekend") names a page of listings, not a place.
const LISTICLE_TITLE=/^(things to do|events in|events this|what'?s on)\b|\bthings to do\b/i;
export function passesInclusionTest(placeName:string,title:string):{ok:true}|{ok:false;reason:string}{
 const name=String(placeName||"").trim();
 if(!name)return{ok:false,reason:"no place name"};
 if(/librar/i.test(name))return{ok:false,reason:"library (event venue, not a Place)"};
 if(LIBRARY_BRANCH.test(name))return{ok:false,reason:"library branch (event venue, not a Place)"};
 if(CIVIC.test(name)||CIVIC_BUILDING.test(name))return{ok:false,reason:"civic building or school, not a public attraction"};
 if(/^(online|virtual|tba|tbd|various|multiple)\b/i.test(name))return{ok:false,reason:"not a physical place"};
 if(AGGREGATOR_NAME.test(name))return{ok:false,reason:"aggregator or listing site, not a place"};
 if(LISTICLE_TITLE.test(String(title||"")))return{ok:false,reason:"a listing or guide page, not a place"};
 if(PROGRAM_WORDS.test(String(title||"")))return{ok:false,reason:"a program or class, not a place"};
 return{ok:true};
}

// ---- Category guess (pure): keywords in the name or title, or null ----
// Null means "no guess" — the candidate waits for a category instead of
// publishing under a wrong one. The 8 merged pairs from Phase 0.
// Broadened Dec 28 after the first live run: names that stalled carried
// signal words the list did not know — a Smithsonian with no "museum" in
// its name, a lab of ornithology — and South Florida's own attraction
// vocabulary (safari, seaquarium, jungle, lighthouse, seashore, winery)
// was missing entirely. Still name/title words only, still deterministic:
// a bare university, county or institution name guesses nothing, exactly
// as before.
const CATEGORY_WORDS:[RegExp,string][]=[
 [/christmas|holiday lights|lights display|light display|holiday display|nativity|holiday house/i,"display"],
 // A wildlife refuge is land you walk, not animals on exhibit: it claims
 // the name before "wildlife" below can route it to the zoo.
 [/wildlife refuge/i,"park"],
 // "Fort" the historic site, never the city: Fort Lauderdale, Fort Myers,
 // Fort Pierce and Fort Worth are place names, not forts.
 [/museum|historic|history|heritage|monastery|mansion|planetarium|science center|science museum|smithsonian|hall of fame|observatory|lighthouse|\bcastle\b|\bfort(?!\s+(lauderdale|myers|pierce|worth)\b)/i,"museum"],
 [/zoo|aquarium|wildlife|animal (park|sanctuary)|safari|jungle|seaquarium|oceanarium|aviary|alligator|gator/i,"zoo"],
 [/garden|botanical|botanic|arboretum|orchid|butterfly|conservatory/i,"garden"],
 [/farm|ranch|orchard|u-pick|berry picking|pumpkin patch|winery|vineyard|corn maze/i,"farm"],
 [/beach|shore|oceanfront|seashore/i,"beach"],
 [/water ?park|waterpark|splash|aquatic|theme park|amusement park|roller coaster|coaster/i,"water"],
 [/park|nature|preserve|trail|wetland|everglades|sanctuary|lagoon|riverwalk|boardwalk|state park|refuge|ornithology|swamp/i,"park"],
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
/** The banner test on MEASURED dimensions (pure): a real photo of a place is
 *  never wider than about 3:1. Most pages never declare their og:image size,
 *  so the declared-size check in extractOgImage is only a bonus signal — the
 *  gate that counts is the downloaded image's actual width and height,
 *  measured at fetch time (see ownSitePhoto). Unknown dimensions fail: an
 *  image that can't be measured can't be believed. */
export const PHOTO_MAX_ASPECT=3.2;
export function photoAspectOk(width:number,height:number):boolean{
 if(!width||!height)return false;
 return width/height<=PHOTO_MAX_ASPECT;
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
// The distinctive words of a place name — normalized, minus the filler
// ("the", "and", "of", "at") — the comparison key for spotting the same
// place under a longer or shorter name.
const NAME_FILLER=new Set(["the","and","of","at"]);
export function placeNameKey(name:string):string[]{
 const seen=new Set<string>();
 for(const w of norm(name).split(" "))if(w.length>=2&&!NAME_FILLER.has(w))seen.add(w);
 return[...seen];
}
/** A close-name match (pure): one name's distinctive words are ALL in the
 *  other's — "Flamingo Gardens & Wildlife Sanctuary" is "Flamingo Gardens"
 *  with a descriptor added, not a second place. Word order doesn't matter
 *  ("Zoo Miami" is "Miami Zoo"); a different distinctive word ("Flamingo
 *  Park") is a different place. */
export function closeNameMatch(a:string,b:string):boolean{
 const ta=placeNameKey(a),tb=placeNameKey(b);
 if(!ta.length||!tb.length)return false;
 const small=ta.length<=tb.length?ta:tb,big=new Set(ta.length<=tb.length?tb:ta);
 return small.every(w=>big.has(w));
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
/** Current-season evidence (pure): does this page text show THIS season —
 *  its year, or dates that belong to it? A seasonal display returns only on
 *  this evidence: pages and guide articles stay up for years, so a page that
 *  merely still LISTS a display would bring back homes that quit, every
 *  November. Bare recurring dates ("Nov 27 – Dec 31", no year) are not
 *  evidence — an untouched page from two seasons ago says the same. A bare
 *  year is not evidence either (every page has a © footer) — the season's
 *  year must sit with a seasonal word, or be part of a real date. */
export function seasonEvidenceOk(text:string,today:string):boolean{
 const win=seasonWindow(new Date(`${today}T12:00:00`));
 const startYear=Number(win.start.slice(0,4)),endYear=Number(win.until.slice(0,4));
 const t=String(text||"");
 const yearEq=(y:string,full:number)=>{const n=Number(y);return n===full||n===full-2000};
 // Written-out dates with their year: "Nov 27, 2026", "December 25 2026",
 // "Jan 1, 2027".
 const novDec=t.match(/\b(?:nov|november|dec|december)\s+\d{1,2}(?:st|nd|rd|th)?\s*,?\s*(\d{4})\b/i);
 if(novDec&&Number(novDec[1])===startYear)return true;
 const jan=t.match(/\b(?:jan|january)\s+\d{1,2}(?:st|nd|rd|th)?\s*,?\s*(\d{4})\b/i);
 if(jan&&Number(jan[1])===endYear)return true;
 // Numeric dates: "11/27/2026", "12/25/26", "1/1/27".
 const numSeason=t.match(/\b(?:11|12)\/\d{1,2}\/(\d{2,4})\b/);
 if(numSeason&&yearEq(numSeason[1],startYear))return true;
 const numJan=t.match(/\b0?1\/\d{1,2}\/(\d{2,4})\b/);
 if(numJan&&yearEq(numJan[1],endYear))return true;
 // ISO dates inside the window.
 if(new RegExp(`\\b${startYear}-(?:11|12)-\\d{2}\\b`).test(t))return true;
 if(new RegExp(`\\b${endYear}-01-\\d{2}\\b`).test(t))return true;
 // The season's year named as this season's, on one line: "Christmas Lights
 // 2026", "the 2026 display", "open through Jan 1, 2027".
 if(new RegExp(`(?:christmas|holiday|lights|display|season|annual|nightly)[^.\\n]{0,40}\\b${startYear}\\b|\\b${startYear}\\b[^.\\n]{0,40}(?:christmas|holiday|lights|display|season)`,"i").test(t))return true;
 if(new RegExp(`(?:through|until|to)\\s+(?:jan|january)\\b[^.\\n]{0,20}\\b${endYear}\\b`,"i").test(t))return true;
 return false;
}
/** The publish decision (pure — the whole matrix in one place): a place
 *  publishes only with verified hours and a stored photo, and a display
 *  only inside its season. Missing hours wait in needs-check (never a
 *  "Hours not published" page). Charging is NOT a gate (Dec 30, 2026): an
 *  unknown charging answer (paid === null) publishes as Free with the
 *  assumed-Free warning — the events rule — so the caller resolves null to
 *  Free plus the warning marker; a missing photo or an out-of-season
 *  display is a draft. */
export function publishGate(o:{hoursClause:string|null;paid:boolean|null;hasPhoto:boolean;isDisplay:boolean;inSeason:boolean}):{status:"published"|"draft"|"needs-check";reason:string|null}{
 if(!o.hoursClause)return{status:"needs-check",reason:"no hours found on the place's site"};
 if(!o.hasPhoto)return{status:"draft",reason:"no verified photo — saved as draft"};
 if(o.isDisplay&&!o.inSeason)return{status:"draft",reason:"outside its season — saved as draft"};
 return{status:"published",reason:null};
}
/** The change-watch comparison (pure): two GUESSED readings of a place's
 *  page — the last one the re-check saved, and the one it just took. Equal:
 *  nothing happened. Different — or the hours stopped reading at all — the
 *  place is flagged for the admin list. The comparison target is always the
 *  pipeline's own last guess, NEVER the stored summary: a hand-written
 *  summary will almost never match a guess word for word, so comparing
 *  against it flagged all 10 hand-written places on the first run, and the
 *  flag could never clear. */
export function reverifyDecision(lastReading:string|null,fresh:string|null):{action:"unchanged"}|{action:"flag";note:string}{
 const s=String(lastReading||""),f=String(fresh||"");
 if(f===s)return{action:"unchanged"};
 if(!f||f.startsWith("Hours not published"))return{action:"flag",note:"the place's page no longer shows readable hours — check it"};
 return{action:"flag",note:`the place's page now reads "${f.slice(0,120)}" (last reading: "${s.slice(0,120)}")`};
}
/** Whether a stored flag is an UNREACHABLE flag (pure): one set because the
 *  place's page could not be fetched at all. fetchPage is the only producer
 *  of such notes, and every one of its failure reasons starts with
 *  "site unreachable" — change notes (reverifyDecision), seasonal notes and
 *  "no hours page on file" never do, so the prefix is the discriminator. */
export function isUnreachableFlag(note:string|null):boolean{
 return String(note||"").startsWith("site unreachable");
}
/** The re-check plan for one place (pure): no saved reading yet — the first
 *  run just establishes the baseline and never flags; otherwise the new
 *  reading is compared against the last guessed one (reverifyDecision), and
 *  the caller saves the new reading either way, so a real change flags once
 *  instead of on every run.
 *
 *  A flag PERSISTS. verify_note is the record that the stored summary may
 *  be stale, so once set it stays until an admin clears it or the stored
 *  summary is actually updated — a later run whose reading merely matches
 *  the flagged reading must NOT clear it: the summary was never fixed, so
 *  the warning would vanish after a day and the stale summary would sit
 *  there unmarked. While a flag is active the check date must not advance
 *  either — last_checked is the public "hours checked" date, and a flagged
 *  place's hours are exactly what is unconfirmed. So every outcome says
 *  whether the caller may advance last_checked (advanceChecked): only an
 *  UNFLAGGED baseline or unchanged reading earns that. A flagged place
 *  whose page changes AGAIN gets its note updated to the newest change.
 *
 *  The ONE exception is an unreachable flag (clearFlag): that flag says
 *  nothing about the summary — only that the page could not be fetched —
 *  so when a later run fetches the page again and the fresh reading equals
 *  the saved one, the block is proven temporary, the place is back to its
 *  confirmed state, and the flag clears on its own with the check date
 *  advancing (that run genuinely re-confirmed the place). If the returning
 *  reading DIFFERS, the plan flags it as a change like any other — the
 *  note becomes a change note, which never auto-clears. A place with no
 *  saved reading yet cannot clear this way: there is nothing to match. */
export function reverifyPlan(lastReading:string|null,fresh:string|null,flagged:boolean,flagNote?:string|null):{action:"baseline"|"unchanged"|"flag";note:string|null;advanceChecked:boolean;clearFlag:boolean}{
 if(!lastReading)return{action:"baseline",note:null,advanceChecked:!flagged,clearFlag:false};
 const d=reverifyDecision(lastReading,fresh);
 if(d.action==="flag")return{action:"flag",note:d.note,advanceChecked:false,clearFlag:false};
 if(flagged&&isUnreachableFlag(flagNote??null))return{action:"unchanged",note:null,advanceChecked:true,clearFlag:true};
 return{action:"unchanged",note:null,advanceChecked:!flagged,clearFlag:false};
}
/** Whether a summary write clears a place's flag (pure): only when the
 *  stored summary ACTUALLY changes to a different value. A write that
 *  leaves the summary as it was — an admin saving other fields, the upsert
 *  re-computing the same line — keeps the flag: the staleness it warns
 *  about is still unresolved. Both summary-writing paths apply this same
 *  comparison in SQL: the admin places editor's save, and the pipeline
 *  upsert (where a published row's summary is protected, so its effective
 *  next summary is the stored one and the flag always survives). */
export function summaryWriteClearsFlag(storedSummary:string|null,nextSummary:string|null):boolean{
 return (storedSummary??null)!==(nextSummary??null);
}
/** How close a Commons photo's own coordinates must land to the PLACE
 *  ITSELF (not its town centre, not the area) to count as located there. */
export const COMMONS_NEAR_MI=2;
/** The Commons location check (pure): a Commons file counts as THIS place
 *  only when it places itself AT the place — its coordinates within a couple
 *  of miles of the place itself, or its title/description/categories naming
 *  the place's ACTUAL town. There is no state-level fallback: a file that
 *  merely says "Florida" proves nothing (Holiday, FL is a real town 200
 *  miles away), and coordinates merely somewhere in the region prove nothing
 *  either. A same-named place in another state ("Holiday Park" in
 *  Pennsylvania) fails: title words alone never prove a photo shows the
 *  place. */
export function commonsLocationOk(place:{lat:number;lon:number}|null,town:string|null,haystack:string,coords:{lat:number;lon:number}|null):boolean{
 if(place&&coords&&milesBetween(place.lat,place.lon,coords.lat,coords.lon)<=COMMONS_NEAR_MI)return true;
 const hay=String(haystack||"").toLowerCase();
 const city=String(town||"").split(",")[0].trim().toLowerCase();
 if(city&&hay.includes(city))return true;
 return false;
}

// ---- Mining: where candidates come from ----
// Every mined row lands in place_candidates on first sight (upsert by
// source_key), so the 2-day rejected_events retention never loses a lead.
// A rejected candidate stays rejected — and a candidate the inclusion test
// NOW rejects (a library branch, an aggregator) is rejected on re-sight
// too while it is still waiting (new / needs-check / failed), so the
// stalled backlog drains at mine time instead of spending a verify
// attempt; a published or draft row is never downgraded by a re-mine. A
// needs-check candidate whose missing field turns up (a website, a town)
// goes back to 'new' for another try. A re-sight NEVER moves a row in the
// verify order: the conflict update below advances last_seen only —
// updated_at, which the verify batch orders by (least-recently-touched
// first), is written by verify outcomes (setCandidate), not by mining, so
// a lead re-mined every day keeps the queue position its first sight
// earned instead of starving the rows behind it.
export const CANDIDATE_UPSERT_SQL=`insert into place_candidates(source_key,source_name,title,place_name,town,website,source_url,category,status,reason)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
 on conflict(source_key) do update set last_seen=now(),
  website=coalesce(place_candidates.website,excluded.website),
  town=coalesce(place_candidates.town,excluded.town),
  category=coalesce(place_candidates.category,excluded.category),
  source_url=coalesce(place_candidates.source_url,excluded.source_url),
  status=case
   when excluded.status='rejected' and place_candidates.status in ('new','needs-check','failed') then 'rejected'
   when place_candidates.status='needs-check' and (excluded.website is not null or excluded.town is not null) then 'new'
   else place_candidates.status end,
  reason=case
   when excluded.status='rejected' and place_candidates.status in ('new','needs-check','failed') then excluded.reason
   when place_candidates.status='needs-check' and (excluded.website is not null or excluded.town is not null) then null
   else place_candidates.reason end
 returning (xmax=0) as inserted`;
async function upsertCandidates(rows:{sourceKey:string;sourceName:string;title:string;placeName:string|null;town:string|null;website:string|null;sourceUrl:string|null;category:string|null;status:CandidateStatus;reason:string|null}[]):Promise<{seen:number;inserted:number}>{
 let inserted=0;
 for(const r of rows){
  const res=await db.query(CANDIDATE_UPSERT_SQL,[r.sourceKey,r.sourceName,r.title,r.placeName,r.town,r.website,r.sourceUrl,r.category,r.status,r.reason]).catch(()=>({rows:[]}));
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
/** The place's own share image, MEASURED before it is believed: fetch the
 *  bytes, read the real dimensions, and only then store. A promo saved as
 *  home-hero.jpg or IMG_4521.jpg passes every file-name check — its shape
 *  (a wide banner) is what gives it away, and most pages never declare the
 *  size, so the declared-size check in extractOgImage can't see it. The
 *  store itself (saveAdminPhoto, the existing photo store) re-reads the
 *  image and enforces its own minimum size. */
async function ownSitePhoto(ogUrl:string):Promise<{stored:string}|{error:string}>{
 try{
  const r=await fetchRetry(ogUrl,{headers:UA,cache:"no-store"},2,20000);
  if(!r.ok)return{error:`could not fetch the site's share image (HTTP ${r.status})`};
  const buf=Buffer.from(await r.arrayBuffer());
  if(buf.length<2000)return{error:"the site's share image did not return a photo"};
  if(buf.length>10_000_000)return{error:"the site's share image is too large"};
  let width=0,height=0;
  try{
   const sharp=(await import("sharp")).default;
   const meta=await sharp(buf,{failOn:"error"}).metadata();
   width=meta.width||0;height=meta.height||0;
  }catch{return{error:"the site's share image is not a readable photo"}}
  if(!photoAspectOk(width,height))return{error:`the site's share image measures ${width}x${height} — a banner shape, not a photo of the place`};
  const stored=await imagesLib.saveAdminPhoto(buf,ogUrl);
  if(!stored)return{error:imagesLib.lastAdminPhotoError||"could not store that photo"};
  return{stored};
 }catch(e:any){return{error:`could not fetch the site's share image (${String(e?.message||e).slice(0,120)})`}}
}
/** File types a Commons photo may be: real photo files only. Commons also
 *  hosts logos (SVG), maps, PDFs, seals and diagrams, and an SVG's rendered
 *  thumbnail is itself a PNG — so the check reads the FILE's own name (its
 *  title), never the thumbnail URL's extension. */
export const COMMONS_PHOTO_EXTS=new Set(["jpg","jpeg","png","webp"]);
/** Words that mark a Commons file as a graphic, not a photo of the place —
 *  matched as WHOLE words, so "Maple Grove" is not rejected for containing
 *  "map". */
export const COMMONS_NONPHOTO_WORD=/\b(?:logo|map|seal|diagram)\b/i;
/** Whether a Commons file (by its "File:..." title) can be the place's
 *  photo at all: a whitelisted photo extension, and no non-photo word in
 *  the title. "Zoo Miami logo.svg" fails twice over; a location map in PNG
 *  fails on its title; an ordinary photo passes. */
export function commonsFileIsPhoto(title:string):boolean{
 const name=String(title||"").replace(/^File:/i,"").trim();
 const m=name.match(/\.([a-z0-9]+)$/i);
 if(!m||!COMMONS_PHOTO_EXTS.has(m[1].toLowerCase()))return false;
 if(COMMONS_NONPHOTO_WORD.test(name))return false;
 return true;
}
// Wikimedia Commons: an image that names the place AND places itself there.
// The file itself must be a photo first (commonsFileIsPhoto): a file like
// "Zoo Miami logo.svg" whose categories name the town would otherwise pass
// the name and location checks and publish as the place's photo.
// The API needs a User-Agent or it 403s; the credit comes from the file's
// artist field. The place's name may be named in the file's title OR its
// description/categories (a butterfly photo's title is the species, not the
// park — its description says where it was taken), and the location check
// (commonsLocationOk) must pass: the file's own words name the place's
// actual town, or its coordinates land within a couple of miles of the
// place itself. Nothing weaker counts — no "Florida" fallback.
async function commonsPhoto(placeName:string,town:string|null,place:{lat:number;lon:number}|null):Promise<{url:string;credit:string}|null>{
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
   if(!commonsFileIsPhoto(title))continue;
   const info=p?.imageinfo?.[0];const thumb=String(info?.thumburl||info?.url||"");
   if(!/^https?:/.test(thumb))continue;
   const meta=info?.extmetadata||{};
   const desc=String(meta?.ImageDescription?.value||"").replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim();
   const cats=String(meta?.Categories?.value||"").replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim();
   const haystack=`${title} ${desc} ${cats}`;
   if(!tokensMatch(tokens,haystack))continue;
   const coord=p?.coordinates?.[0];
   const coords=coord&&Number.isFinite(Number(coord.lat))&&Number.isFinite(Number(coord.lon))?{lat:Number(coord.lat),lon:Number(coord.lon)}:null;
   if(!commonsLocationOk(place,town,haystack,coords))continue;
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
// photo is never replaced by a failed fetch (the coalesces). The insert also
// seeds last_reading with the pipeline's own computed summary ($9 again):
// that reading is the baseline the re-check compares its next guess against.
// A verify_note flag clears in this upsert only when it writes a NEW
// summary_line — which, given the published-row protection above, can only
// happen for a draft: the flag means "the stored summary may be stale", and
// a genuinely new summary is its resolution. Any other upsert (same summary
// recomputed, or a published row whose summary is kept) leaves the flag.
async function upsertAttraction(a:{slug:string;name:string;town:string;category:string;address:string|null;latitude:number|null;longitude:number|null;website:string;summaryLine:string;hoursUrl:string;setting:null;paid:boolean;freeAssumed:boolean;description:string;goodToKnow:null;photoUrl:string|null;imageUrl:string|null;photoCredit:string|null;photoSource:string|null;status:"draft"|"published";untilDate:string|null;seasonStart:string|null;photoStatus:string|null;venueMatch:string;lastChecked:string}):Promise<string|null>{
 const saved=await db.query(`insert into attractions(slug,name,town,category,address,latitude,longitude,website,summary_line,last_reading,hours_url,setting,paid,description,good_to_know,photo_url,image_url,photo_credit,photo_source,status,until_date,season_start,photo_status,venue_match,last_checked,free_assumed)
  values($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
  on conflict(slug) do update set
   name=case when attractions.status='published' then attractions.name else excluded.name end,
   town=case when attractions.status='published' then attractions.town else excluded.town end,
   category=case when attractions.status='published' then attractions.category else excluded.category end,
   address=coalesce(excluded.address,attractions.address),
   latitude=coalesce(excluded.latitude,attractions.latitude),longitude=coalesce(excluded.longitude,attractions.longitude),
   website=case when attractions.status='published' then attractions.website else excluded.website end,
   summary_line=case when attractions.status='published' then attractions.summary_line else excluded.summary_line end,
   last_reading=case when attractions.status='published' then attractions.last_reading else excluded.last_reading end,
   hours_url=case when attractions.status='published' then attractions.hours_url else excluded.hours_url end,
   paid=case when attractions.status='published' then attractions.paid else excluded.paid end,
   free_assumed=case when attractions.status='published' then attractions.free_assumed else excluded.free_assumed end,
   description=coalesce(nullif(excluded.description,''),attractions.description),
   photo_url=coalesce(excluded.photo_url,attractions.photo_url),
   image_url=coalesce(excluded.image_url,attractions.image_url),
   photo_credit=coalesce(excluded.photo_credit,attractions.photo_credit),
   photo_source=coalesce(excluded.photo_source,attractions.photo_source),
   status=case when attractions.status='published' then attractions.status else excluded.status end,
   until_date=case when attractions.status='published' then attractions.until_date else excluded.until_date end,
   season_start=case when attractions.status='published' then attractions.season_start else excluded.season_start end,
   photo_status=case when excluded.image_url is not null then 'stored' when excluded.photo_status is not null then excluded.photo_status else attractions.photo_status end,
   venue_match=excluded.venue_match,last_checked=excluded.last_checked,
   verify_note=case when attractions.status<>'published' and excluded.summary_line is distinct from attractions.summary_line then null else attractions.verify_note end,updated_at=now()
  returning slug`,[a.slug,a.name,a.town,a.category,a.address,a.latitude,a.longitude,a.website,a.summaryLine,a.hoursUrl,a.setting,
   a.paid,a.description,a.goodToKnow,a.photoUrl,a.imageUrl,a.photoCredit,a.photoSource,a.status,a.untilDate,a.seasonStart,
   a.photoStatus,a.venueMatch,a.lastChecked,a.freeAssumed]).catch(()=>({rows:[]}));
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
/** How near an existing place must be for a close name to count as the SAME
 *  place: the same town, or this many miles apart. */
export const CLOSE_PLACE_RADIUS_MI=15;
/** An existing place this candidate would duplicate: a CLOSE name nearby.
 *  Exact-name rows are skipped — those are this candidate's own row (or an
 *  exact duplicate), and the slug and venue-match paths already reuse them.
 *  This check exists for the name that comes back LONGER than the curated
 *  one — "Flamingo Gardens & Wildlife Sanctuary" vs the curated "Flamingo
 *  Gardens" — which exact matching waved through into a second page and a
 *  second card. Published matches win over drafts. */
async function findClosePlace(placeName:string,town:string|null,latitude:number|null,longitude:number|null):Promise<{slug:string;name:string;status:string}|null>{
 const {rows}=await db.query("select slug,name,town,status,latitude,longitude from attractions order by (status='published') desc").catch(()=>({rows:[]}));
 for(const r of rows){
  const existing=String(r.name||"");
  if(norm(existing)===norm(placeName))continue;
  if(!closeNameMatch(placeName,existing))continue;
  const sameTown=!!town&&String(r.town||"").toLowerCase()===town.toLowerCase();
  const rLat=r.latitude==null?null:Number(r.latitude),rLng=r.longitude==null?null:Number(r.longitude);
  const near=latitude!=null&&longitude!=null&&rLat!=null&&rLng!=null&&milesBetween(latitude,longitude,rLat,rLng)<=CLOSE_PLACE_RADIUS_MI;
  if(sameTown||near)return{slug:String(r.slug),name:existing,status:String(r.status)};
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
export type VerifyResult={status:"published"|"draft"|"needs-check"|"rejected"|"failed"|"skipped";slug:string|null;reason:string|null;free?:boolean};
/** Does a verify outcome consume one of the run's counted attempts (pure)?
 *  Only a candidate that was actually fetched and evaluated for publish
 *  counts. Outcomes resolved at the gate, before any fetch — no place
 *  name, an inclusion-test rejection, no town, no category, no website —
 *  carry free:true and resolve without counting, the same way an
 *  out-of-area skip never counts: a queue full of junk that can never
 *  publish must not spend the day's real attempts. */
export function verifyAttemptCounts(res:VerifyResult):boolean{
 return res.status!=="skipped"&&!res.free;
}
/** Verify one candidate against its own site and publish it when it passes.
 *  Never invents a fact: no website, no category or no readable hours land
 *  the candidate in needs-check; an unknown charging answer publishes as
 *  Free with the assumed-Free warning (the events rule), never a guessed
 *  price; a missing photo (or a display outside its season) is a draft. A
 *  place that is already published is left completely unchanged. The
 *  verdicts reached before any fetch (no name, the inclusion test, no
 *  town, no category, no website) are marked free: they cost the run no
 *  counted attempt (see verifyAttemptCounts). */
export async function verifyCandidate(candidateId:number):Promise<VerifyResult>{
 const c=await loadCandidate(candidateId);
 if(!c)return{status:"failed",slug:null,reason:"candidate not found"};
 const placeName=(c.placeName||sourcePlaceName(c.sourceName)||c.title).trim();
 if(!placeName){await setCandidate(c.id,"needs-check","no place name");return{status:"needs-check",slug:null,reason:"no place name",free:true}}
 const test=passesInclusionTest(placeName,c.title);
 if(!test.ok){await setCandidate(c.id,"rejected",test.reason);return{status:"rejected",slug:null,reason:test.reason,free:true}}
 // Town first, so an out-of-area candidate costs no network fetch and no
 // category verdict: it stays 'new' for its own area's run instead of being
 // marked anything final.
 const v=await venueFacts(placeName);
 let town=c.town||v?.city||null;
 if(town&&!/^[A-Za-z .]+, [A-Z]{2}$/.test(town))town=null;
 if(town&&!isPilotTown(town))return{status:"skipped",slug:null,reason:`outside the ${PILOT_AREA} pilot (${town})`};
 if(!town){await setCandidate(c.id,"needs-check","no town on file",{placeName});return{status:"needs-check",slug:null,reason:"no town on file",free:true}}
 const category=c.category||guessCategory(placeName,c.title);
 if(!category||!isPlaceCategory(category)){await setCandidate(c.id,"needs-check","no category guess",{placeName,town});return{status:"needs-check",slug:null,reason:"no category guess",free:true}}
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
 // A close name nearby is the same place under a longer name — creating it
 // again would put a second page and a second card on the site. A published
 // match means the place is already live (left unchanged); a draft match
 // means it is already on file, so this candidate waits with it instead of
 // duplicating it.
 const close=await findClosePlace(placeName,town,v?.latitude??null,v?.longitude??null);
 if(close){
  if(close.status==="published"){
   await db.query("update attractions set last_checked=current_date,updated_at=now() where slug=$1",[close.slug]).catch(()=>{});
   await setCandidate(c.id,"published",null,{placeName,town,category});
   return{status:"published",slug:close.slug,reason:`already published as ${close.name} — left unchanged`};
  }
  await setCandidate(c.id,"draft",`already on file as ${close.name} — not duplicated`,{placeName,town,category});
  return{status:"draft",slug:close.slug,reason:`already on file as ${close.name} — not duplicated`};
 }
 const website=await resolveWebsite({...c,placeName,town});
 if(!website){await setCandidate(c.id,"needs-check","no website on file",{placeName,town,category});return{status:"needs-check",slug:null,reason:"no website on file",free:true}}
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
 // Unknown charging no longer waits (Dec 30, 2026 — the events rule): the
 // place publishes as Free WITH the assumed-Free warning (free_assumed),
 // so the reader is told no price information was found. A price is still
 // never invented — the summary line carries none — and a price found on a
 // later verify clears the mark through the upsert (a published row is
 // curated and keeps its own reading until an admin updates it).
 const freeAssumed=paid===null;
 if(paid===null)paid=false;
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
 // Photo by provenance, under the strict rules (see the header): Wikimedia
 // Commons FIRST — a photo with a checked location is better evidence than
 // a site's share image — then the place's own site (its og:image, promos
 // rejected by file name and by measured shape). No photo passes: the place
 // is a draft, never in browse.
 let photoUrl:string|null=null,imageUrl:string|null=null,photoCredit:string|null=null,photoSource:"own-site"|"commons"|null=null,photoFail="";
 const commons=await commonsPhoto(placeName,town,latitude!=null&&longitude!=null?{lat:latitude,lon:longitude}:null);
 if(commons){
  const stored=await storeAdminPhotoFromUrl(commons.url);
  if(stored){photoUrl=commons.url;imageUrl=stored;photoCredit=commons.credit;photoSource="commons"}
  else photoFail=imagesLib.lastAdminPhotoError||"could not store that photo";
 }
 if(!imageUrl){
  const og=extractOgImage(fetched.html,website);
  if(og){
   const own=await ownSitePhoto(og);
   if("stored" in own){photoUrl=og;imageUrl=own.stored;photoCredit=placeName;photoSource="own-site"}
   else photoFail=own.error;
  }
  if(!imageUrl&&!photoFail)photoFail="no verified photo found (Commons and the place's own site)";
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
  summaryLine:buildSummaryLine(hoursClause,price),hoursUrl,setting:null,paid,freeAssumed,
  description:descriptionFromPage(fetched.html,pageText(fetched.html)),goodToKnow:null,
  photoUrl,imageUrl,photoCredit,photoSource,status:gate.status==="published"?"published":"draft",
  untilDate:win?win.until:null,seasonStart:win?win.start:null,
  photoStatus:imageUrl?"stored":`failed: ${photoFail}`,
  venueMatch:match,lastChecked:today});
 if(!saved){await setCandidate(c.id,"failed","could not save the place",{placeName,town,website,category});return{status:"failed",slug:null,reason:"could not save the place"}}
 await setCandidate(c.id,gate.status,gate.reason,{placeName,town,website,category});
 return{status:gate.status,slug,reason:gate.reason};
}
/** Verify order for one candidate row (pure): lower is verified sooner, so a
 *  batch spends its attempts on candidates that can actually publish in the
 *  pilot area. A 'new' row with a category and a pilot (or not-yet-known)
 *  town goes first; a 'new' row whose town is known to be outside the pilot
 *  will skip for free, so it follows everything publishable; a 'new' row
 *  with no category guess may still resolve a town and skip, so it follows
 *  the categorized rows; retries (failed / draft / a "charging unknown"
 *  needs-check row) come last, categorized first. A town that does not
 *  resolve to coordinates counts as unknown. */
export function verifyRank(r:{status:string;category:string|null;town:string|null}):number{
 const knownNonPilot=!!r.town&&/^[A-Za-z .]+, [A-Z]{2}$/.test(r.town)&&townCoords(r.town)!=null&&!isPilotTown(r.town);
 if(r.status==="new"){
  if(r.category)return knownNonPilot?1:0;
  return 2;
 }
 return r.category?3:4;
}
/** Verify the next batch of candidates for one area (new, failed and draft
 *  rows — a draft retries its photo, a failed run retries its website — plus
 *  needs-check rows stuck on "charging unknown": the Dec 30, 2026 rule
 *  publishes those as assumed-Free, so they retry here instead of staying
 *  stuck; other needs-check reasons still wait for their missing field).
 *  The batch is fetched least-recently-touched first, then ordered by
 *  verifyRank, so publishable pilot candidates are verified before
 *  out-of-area rows (which skip for free) and before retries — a queue full
 *  of old out-of-area leads can't starve the places that can go live. The
 *  cap counts only real attempts (verifyAttemptCounts): candidates the
 *  gate resolves without a fetch are tallied as `free` and the batch keeps
 *  going until the cap is spent on candidates that were actually fetched. */
export async function runVerify(area:string,limit=MAX_VERIFY_PER_RUN,budgetMs=240000):Promise<{attempted:number;published:number;drafts:number;needsCheck:number;rejected:number;failed:number;skippedOutOfArea:number;free:number;details:VerifyResult[]}>{
 if(area!==PILOT_AREA)throw new Error(`only the ${PILOT_AREA} pilot is wired — ${area} is not an area yet`);
 await ensureSchema();
 const t0=Date.now();
 const rows=(await db.query(`select id,status,category,town from place_candidates where status in ('new','failed','draft') or (status='needs-check' and reason='charging unknown')
  order by updated_at asc, first_seen asc limit $1`,[Math.min(limit*20,400)]).catch(()=>({rows:[]}))).rows;
 rows.sort((a:any,b:any)=>verifyRank(a)-verifyRank(b));
 const out={attempted:0,published:0,drafts:0,needsCheck:0,rejected:0,failed:0,skippedOutOfArea:0,free:0,details:[] as VerifyResult[]};
 for(const r of rows){
  if(out.attempted>=limit||Date.now()-t0>budgetMs)break;
  const res=await verifyCandidate(Number(r.id));
  if(res.status==="skipped"){out.skippedOutOfArea++;continue}
  if(verifyAttemptCounts(res))out.attempted++;else out.free++;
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
// The comparison is guess against guess: each run saves its reading in
// last_reading and flags only when the NEXT reading differs from it — the
// stored (possibly hand-written) summary is never the target, so curated
// places are not flagged for merely being hand-written, and a real change
// flags once instead of forever. The first run on a place just saves the
// baseline. A flag PERSISTS: it stays until an admin clears it or the
// stored summary is actually updated (the admin save and the publish
// upsert both clear it when — and only when — they write a new summary).
// An admin can also clear any flag by hand (the admin places route's
// clearFlag action), and one kind clears itself: an UNREACHABLE flag
// (the page could not be fetched) auto-clears when a later run fetches
// the page and the reading matches the saved one — that flag never said
// the summary was wrong.
// A flagged place whose page stops changing keeps its flag, and its check
// date stays frozen — the summary is unconfirmed, so the public "checked
// on" date must not advance and the warning must not quietly expire after
// a day. Flagging itself never moves the check date either. Seasonal
// displays follow their window (Nov 1 – Jan 1): one
// whose season has ended is readied for the NEXT season as a draft when its
// page still lists it (never brought back for the whole year), and a draft
// whose season has started publishes again only when its page shows THIS
// season's year or dates — a page that merely still lists the display is
// years-old evidence, not a return. No manual re-confirmation either way.
// Flagged places and failed photos queue themselves (photoRetryDue /
// reverifyQueue below): a verify_note flag or a failed photo fetch puts the
// place at the front of this step's work list, and a photo that never stored
// is retried here — the admin re-verify and clear-flag buttons are no longer
// part of the loop.
const ymdOf=(v:unknown):string|null=>{const s=dateToYmd(v);return s&&/^\d{4}-\d{2}-\d{2}/.test(s)?s.slice(0,10):null};
/** A place is due a photo re-verify — the admin "re-verify photo" button, automated — when it has
 *  a photo URL on file but no stored copy, or its last photo fetch failed (photo_status records
 *  the failure). Seasonal displays are excluded: their re-check gates on season evidence, not on
 *  the photo. Pure, so tests can drive it. */
export function photoRetryDue(r:{category?:unknown;photo_url?:unknown;image_url?:unknown;photo_status?:unknown}):boolean{
 if(String(r?.category||"")==="display")return false;
 if(!String(r?.photo_url||""))return false;
 if(!r?.image_url)return true;
 return String(r?.photo_status||"").startsWith("failed");
}

/** The re-check work list: flagged places first (a verify_note flag or a failed photo fetch is the
 *  place itself asking for a check), then seasonal displays, then the stalest-first rotation —
 *  deduped by slug and capped, except the flagged queue is never the part that gets cut. Pure, so
 *  tests can drive it. */
export function reverifyQueue<T extends {slug?:unknown}>(flagged:T[],displays:T[],rotation:T[],cap:number):T[]{
 const seen=new Set<string>(),out:T[]=[];
 for(const r of [...flagged,...displays,...rotation]){const s=String(r?.slug||"");if(!s||seen.has(s))continue;seen.add(s);out.push(r)}
 return out.slice(0,Math.max(cap,flagged.length));
}

export async function reverifyPlaces(area:string,limit=MAX_REVERIFY_PER_RUN,budgetMs=240000):Promise<{checked:number;updated:number;flagged:number;returned:number;details:{slug:string;result:string}[]}>{
 if(area!==PILOT_AREA)throw new Error(`only the ${PILOT_AREA} pilot is wired — ${area} is not an area yet`);
 await ensureSchema();
 const t0=Date.now();
 const today=new Date().toISOString().slice(0,10);
 const out={checked:0,updated:0,flagged:0,returned:0,details:[] as {slug:string;result:string}[]};
 const cols="slug,name,town,category,website,summary_line,last_reading,hours_url,until_date,season_start,status,verify_note,photo_url,image_url,photo_status";
 // The flagged queue comes FIRST: a place carrying a verify_note flag, or a stored photo whose
 // last fetch failed, is re-checked on its own — ahead of the seasonal displays and the
 // last_checked rotation — instead of waiting for an admin to press the re-verify or clear-flag
 // buttons. Flags order oldest-first; flag() bumps updated_at when a place is re-flagged, so a
 // place whose page keeps changing rotates to the back of the queue instead of holding the
 // front of every run. Drafts are included: today the rotation only selects published rows, so
 // a flagged draft (usually a photo that never stored) was never re-checked at all.
 const flagged=(await db.query(`select ${cols} from attractions
  where verify_note is not null or photo_status like 'failed%' order by (verify_note is not null) desc,updated_at asc nulls first`).catch(()=>({rows:[]}))).rows;
 const displays=(await db.query(`select ${cols} from attractions
  where category='display'`).catch(()=>({rows:[]}))).rows;
 const rows=(await db.query(`select ${cols} from attractions
  where status='published' and category<>'display' order by last_checked asc nulls first limit $1`,[limit*2]).catch(()=>({rows:[]}))).rows;
 const work=reverifyQueue(flagged,displays,rows,limit*2);
 // Flagging NEVER moves the check date: last_checked is the public
 // "hours checked" date, and a flagged place's hours are exactly what is
 // unconfirmed. The flag itself persists until an admin clears it or the
 // stored summary is actually updated (see reverifyPlan).
 const flag=async(slug:string,note:string)=>{
  await db.query("update attractions set verify_note=$2,updated_at=now() where slug=$1",[slug,note]).catch(()=>{});
  out.flagged++;out.details.push({slug,result:`flagged: ${note}`});
 };
 for(const r of work){
  if(out.checked+out.updated+out.flagged+out.returned>=limit||Date.now()-t0>budgetMs)break;
  const slug=String(r.slug),name=String(r.name||""),town=String(r.town||"");
  if(!isPilotTown(town))continue;
  const url=String(r.hours_url||r.website||"");
  const isDisplay=String(r.category||"")==="display";
  // Photo re-verify, automated: a place due one (photoRetryDue) gets its photo re-fetched here
  // instead of waiting for the admin button. A stored photo is the publish gate everywhere else
  // in this pipeline, so a draft whose photo now stores publishes — and the summary re-check
  // below still runs for it in this same pass. A failed fetch never drops a stored copy:
  // photo_status records the failure, exactly like the button. The flag itself is untouched —
  // it resolves by the summary rules below, not by the photo.
  let statusNow=String(r.status);
  if(photoRetryDue(r)){
   const stored=await storeAdminPhotoFromUrl(String(r.photo_url));
   if(stored){
    const wasDraft=statusNow!=="published";
    await db.query(`update attractions set image_url=$2,photo_status='stored',updated_at=now()${wasDraft?",status='published'":""} where slug=$1`,[slug,stored]).catch(()=>{});
    r.image_url=stored;r.photo_status="stored";
    if(wasDraft){statusNow="published";out.updated++;out.details.push({slug,result:"photo re-stored — published (the photo was the only thing holding it back)"})}
    else{out.checked++;out.details.push({slug,result:"photo re-stored"})}
   }else{
    await db.query("update attractions set photo_status=$2,updated_at=now() where slug=$1",[slug,`failed: ${imagesLib.lastAdminPhotoError||"could not store that photo"}`]).catch(()=>{});
    out.details.push({slug,result:`photo re-verify failed: ${imagesLib.lastAdminPhotoError||"could not store that photo"}`});
    if(statusNow!=="published"){out.checked++;continue}
   }
  }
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
    // Readying for next season confirms nothing about the summary, so the
    // check date stays where it was — and an active flag survives the
    // transition (it clears only via an admin save or a summary update).
    await db.query("update attractions set season_start=$2,until_date=$3,status='draft',updated_at=now() where slug=$1",[slug,win.start,win.until]).catch(()=>{});
    out.returned++;out.details.push({slug,result:`season over — readied for next season (from ${win.start}) as a draft`});continue;
   }
   await flag(slug,"display not listed on its page — check");continue;
  }
  if(isDisplay&&state==="in"&&String(r.status)!=="published"){
   // Its season has started: publish it again only on CURRENT-season
   // evidence — the page shows this season's year or dates. A page that
   // merely still lists the display proves nothing: pages and guide
   // articles stay up for years, and a home that quit would otherwise
   // reappear every November. No human confirmation either way — the
   // evidence is the gate, and without it the display stays hidden and
   // flagged.
   if(!url){await flag(slug,"no hours page on file");continue}
   const fetched=await fetchPage(url);
   if(!fetched.ok){await flag(slug,fetched.reason);continue}
   const seasonText=pageText(fetched.html);
   if(!tokensMatch(placeNameTokens(name),seasonText)){await flag(slug,"display not listed on its page — check");continue}
   if(!seasonEvidenceOk(seasonText,today)){await flag(slug,"no sign of this season on its page — stays hidden until the page shows this season's year or dates");continue}
   await db.query("update attractions set status='published',last_checked=current_date,verify_note=null,updated_at=now() where slug=$1",[slug]).catch(()=>{});
   out.returned++;out.details.push({slug,result:"returned for the season"});continue;
  }
  if(statusNow!=="published")continue;
  if(!url){await flag(slug,"no hours page on file");continue}
  const fetched=await fetchPage(url);
  if(!fetched.ok){await flag(slug,fetched.reason);continue}
  const text=pageText(fetched.html);
  const fresh=buildSummaryLine(hoursClauseFromText(text),adultPriceFromText(text));
  // Guess against guess: compare against the last saved reading, never the
  // stored summary — and save this reading either way, so a real change
  // flags once instead of on every run, and a first run only baselines.
  // A flag persists across runs until it is resolved (an admin clearing
  // it, or the summary actually being updated): an unchanged reading on a
  // flagged place keeps the flag and does not move the check date. The
  // exception is an unreachable flag whose site loads again with a
  // matching reading — that one clears itself (see reverifyPlan).
  const plan=reverifyPlan(r.last_reading==null?null:String(r.last_reading),fresh,!!r.verify_note,r.verify_note==null?null:String(r.verify_note));
  if(plan.action==="flag"){
   await db.query("update attractions set last_reading=$2,updated_at=now() where slug=$1",[slug,fresh]).catch(()=>{});
   await flag(slug,String(plan.note||"the place's page changed — check it"));
  }else if(plan.clearFlag){
   // The flag was unreachable-only and the site loads again with the same
   // reading as the saved one: the block was temporary and the place is
   // back to its confirmed state, so the flag clears on its own and the
   // check date advances — this run genuinely re-confirmed the place.
   await db.query("update attractions set last_reading=$2,last_checked=current_date,verify_note=null,updated_at=now() where slug=$1",[slug,fresh]).catch(()=>{});
   out.checked++;out.details.push({slug,result:"checked, unchanged — unreachable flag cleared (site loads again, reading matches)"});
  }else if(plan.advanceChecked){
   await db.query("update attractions set last_reading=$2,last_checked=current_date,updated_at=now() where slug=$1",[slug,fresh]).catch(()=>{});
   out.checked++;out.details.push({slug,result:plan.action==="baseline"?"checked, baseline reading saved":"checked, unchanged"});
  }else{
   // Flagged, and the reading matches the flagged one: the flag STAYS (the
   // stored summary was never updated, so the staleness it warns about is
   // unresolved) and the check date does not move. Only the saved reading
   // is refreshed, so a further change still flags against the newest guess.
   await db.query("update attractions set last_reading=$2,updated_at=now() where slug=$1",[slug,fresh]).catch(()=>{});
   out.checked++;out.details.push({slug,result:"checked, unchanged — flag kept (summary not updated)"});
  }
 }
 return out;
}

// ---- The run: mine, verify, re-verify, in that order, inside one budget ----
export type PlacesIngestStep="mine"|"verify"|"reverify"|"all";
export type PlacesIngestSummary={ok:true;step:PlacesIngestStep;area:string;trigger:string;mined:number;inserted:number;bySource:{rejected:number;venues:number;admission:number;sources:number};attempted:number;published:number;drafts:number;needsCheck:number;rejected:number;failed:number;skippedOutOfArea:number;resolvedFree:number;reverified:{checked:number;updated:number;flagged:number;returned:number};notes:string[];startedAt:string;finishedAt:string};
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
  skippedOutOfArea:0,resolvedFree:0,reverified:{checked:0,updated:0,flagged:0,returned:0},notes:[],startedAt,finishedAt:""};
 try{
  if(step==="mine"||step==="all"){
   const m=await mineCandidates(area);
   summary.mined=m.mined;summary.inserted=m.inserted;summary.bySource=m.bySource;
   summary.notes.push(`mined ${m.mined} candidates (${m.inserted} new) from rejected listings (${m.bySource.rejected}), venues (${m.bySource.venues}), admission seed (${m.bySource.admission}) and registry sources (${m.bySource.sources})`);
  }
  if((step==="verify"||step==="all")&&left()>10000){
   const v=await runVerify(area,opts?.limit??MAX_VERIFY_PER_RUN,left());
   summary.attempted=v.attempted;summary.published=v.published;summary.drafts=v.drafts;summary.needsCheck=v.needsCheck;
   summary.rejected=v.rejected;summary.failed=v.failed;summary.skippedOutOfArea=v.skippedOutOfArea;summary.resolvedFree=v.free;
   summary.notes.push(`verified ${v.attempted}: ${v.published} published, ${v.drafts} drafts (no photo), ${v.needsCheck} need checking, ${v.rejected} rejected, ${v.failed} failed, ${v.skippedOutOfArea} out of area${v.free?`, ${v.free} resolved at the gate (no fetch, not counted)`:""}`);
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
