import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {ES,RU} from "../lib/i18n-dict";
import {ATTRACTION_SEED,admissionLabel,isAttractionSlug,normVenueName,distanceText,fullAddress,placeShareText,placeSharePath,milesToPlace,dateToYmd,PLACE_CATEGORIES,categoryLabel,sortPlacesByDistance,visitorFromHeaders,visitorFromOrigin,originQuery,DEFAULT_VISITOR,parseHours,isOpenOn,isOpenDuring,TIME_BUCKETS,rangeDays,placeMatchesFilters,nearestTown,QUIET_DAY_MAX_EVENTS,DEFAULT_PLACE_RADIUS_MI} from "../lib/attractions";

// "Places to go" (Pedro, Dec 24, 2026): places get their own lane, never mixed into the
// dated event feed. 2A-1 is the first slice only — the attractions table, the place page,
// Tinez Farms seeded as the only entry, and its upcoming events wired by venue match.
// Every rule below is general: no fixture names a fix for one place.

// ---- Admission label (Pedro's decision 4, Dec 24; Phase 0, Dec 27) ----
// A verified price shows; a place known to charge with no verified price shows
// "Price not listed" — never a guessed number, never a default to Free. The price
// comes from the summary line ("Daily 9:30 AM–5 PM · from $24"): the "from $X"
// is the verified adult admission, and the full list lives on the official page.
test("admissionLabel: free, priced from the summary line, and price-not-listed",()=>{
 assert.equal(admissionLabel({paid:false}),"Free");
 assert.equal(admissionLabel({paid:true,summaryLine:"Tue–Sun 10 AM–5 PM · from $13"}),"from $13");
 assert.equal(admissionLabel({paid:true,summaryLine:"Mon–Sat 10 AM–5 PM; Sun 12 PM–5 PM · from $29.50"}),"from $29.50");
 assert.equal(admissionLabel({paid:true,summaryLine:"Hours not published"}),"Price not listed");
 assert.equal(admissionLabel({paid:true,summaryLine:null}),"Price not listed");
 assert.equal(admissionLabel({paid:true}),"Price not listed");
});

// ---- Slugs ----
test("isAttractionSlug: only lowercase letters, digits and single dashes",()=>{
 for(const s of ["tinez-farms","flamingo-gardens","zoo-miami","a","a1-b2"])assert.equal(isAttractionSlug(s),true,s);
 for(const s of ["","Tinez Farms","tinez_farms","tinez--farms","-tinez","tinez-","../x","tinez/farms"])assert.equal(isAttractionSlug(s),false,s);
});

// ---- Venue matching ----
test("normVenueName: the same normalization as venueAdmission",()=>{
 assert.equal(normVenueName("Tinez Farms"),"tinez farms");
 assert.equal(normVenueName("Tinez Farms, 16405 SW 177th Ave"),"tinez farms");
 assert.equal(normVenueName("Tom & Jerry's Farm"),"tom and jerry s farm");
 assert.equal(normVenueName("  Flamingo Gardens  "),"flamingo gardens");
});

// ---- lastChecked: a DB `date` column arrives as a JS Date, not a string ----
// The preview 500 (PR #109): loadAttraction passed r.last_checked straight through
// while the page does new Date(`${a.lastChecked}T12:00:00`) — a stringified Date
// makes that Invalid, and Intl.DateTimeFormat throws RangeError. Normalize at the
// boundary (dateToYmd) so the value is always the "YYYY-MM-DD" string its type declares.
test("dateToYmd: a DB Date becomes YYYY-MM-DD, strings and null pass through",()=>{
 assert.equal(dateToYmd(new Date("2026-12-24")),"2026-12-24");
 assert.equal(dateToYmd("2026-12-24"),"2026-12-24");
 assert.equal(dateToYmd(null),null);
 // the exact page expression that threw on preview:
 assert.equal(new Intl.DateTimeFormat("en-US",{month:"long",day:"numeric",year:"numeric"}).format(new Date(`${dateToYmd(new Date("2026-12-24"))}T12:00:00`)),"December 24, 2026");
});

// ---- Distance ----
test("distanceText: one decimal in miles, empty when unknown",()=>{
 assert.equal(distanceText(12.44),"12.4 mi");
 assert.equal(distanceText(0),"0.0 mi");
 assert.equal(distanceText(null),"");
 assert.equal(distanceText(undefined),"");
 assert.equal(distanceText(NaN),"");
});
test("placeShareText: same shape as the event share text — name, hours when known, town",()=>{
 assert.equal(placeShareText("Tinez Farms","Tue–Sun 10 AM–5 PM","Miami, FL"),"Tinez Farms — Tue–Sun 10 AM–5 PM · Miami, FL");
 assert.equal(placeShareText("Tinez Farms",null,"Miami, FL"),"Tinez Farms — Miami, FL");
 assert.equal(placeShareText("Tinez Farms",undefined,"Miami, FL"),"Tinez Farms — Miami, FL");
 assert.equal(placeShareText("Tinez Farms","","Miami, FL"),"Tinez Farms — Miami, FL");
});
test("placeSharePath: the canonical place page path",()=>{
 assert.equal(placeSharePath("tinez-farms"),"/places/tinez-farms");
 assert.equal(placeSharePath("graziani-family-christmas-lights"),"/places/graziani-family-christmas-lights");
});
test("milesToPlace: Sunrise to Tinez Farms is a real drive, nulls stay null",()=>{
 const tinez={latitude:25.613937,longitude:-80.4766847};
 const mi=milesToPlace(tinez,{lat:26.15,lng:-80.29});
 assert.ok(mi!=null&&mi>30&&mi<45,`expected 30-45 mi, got ${mi}`);
 assert.equal(milesToPlace(tinez,null),null);
 assert.equal(milesToPlace({latitude:null,longitude:null},{lat:26.15,lng:-80.29}),null);
});

// ---- The seed (2A-1 seeded Tinez Farms; 2A-2 adds four more) ----
test("ATTRACTION_SEED: ten places, Tinez Farms fully curated",()=>{
 assert.equal(ATTRACTION_SEED.length,10,"2A-1 seeds one place, 2A-2 adds four, the Christmas homes add five");
 const t=ATTRACTION_SEED[0];
 assert.equal(t.slug,"tinez-farms");
 assert.equal(t.name,"Tinez Farms");
 assert.equal(t.town,"Miami, FL");
 assert.equal(t.category,"farm");
 assert.ok(/^16405 SW 177th Ave/.test(t.address));
 assert.equal(t.website,"https://www.tinezfarms.com/");
 // Hours from the farm's own admission page, crawled Dec 24, 2026: closed Mondays.
 // (Other guides list closed Tuesdays for the Christmas season; the farm's own site wins.)
 // The summary line carries the day range and the verified "from" adult admission.
 assert.ok(t.summaryLine.includes("Tue–Sun"),`summary line should carry the day range, got: ${t.summaryLine}`);
 assert.ok(t.summaryLine.includes("from $13"),`summary line should carry the verified from-price, got: ${t.summaryLine}`);
 assert.equal(t.paid,true);
 assert.ok((t.summaryLine||"").includes("from $"),"a paid place with a verified price shows it");
 assert.ok(t.description.length>40);
 assert.ok(t.goodToKnow&&t.goodToKnow.length>10);
 assert.ok((t.photoUrl||"").startsWith("https://"),"the place's own photo URL");
 assert.equal(t.venueMatch,normVenueName(t.name));
 assert.equal(t.lastChecked,"2026-12-24");
 assert.ok(t.latitude!=null&&t.latitude>25&&t.latitude<26,"latitude in Miami");
 assert.ok(t.longitude!=null&&t.longitude>-81&&t.longitude<-80,"longitude in Miami");
 // Every entry, Tinez included, carries the full curated set — no bare rows.
 for(const s of ATTRACTION_SEED){
  assert.ok(isAttractionSlug(s.slug),`bad slug ${s.slug}`);
  assert.ok(s.name.length>2);
  assert.ok(/, FL$/.test(s.town),`town ends ", FL": ${s.town}`);
  assert.ok(PLACE_CATEGORIES.some(c=>c.key===s.category),`unknown category ${s.category}`);
  assert.ok(s.address.length>10);
  assert.ok(s.website.startsWith("https://"));
  assert.ok(s.summaryLine.length>5);
  assert.ok(s.hoursUrl.startsWith("https://"),`${s.slug} links to the official hours page`);
  // Admission and photo differ by kind: the five ticketed places charge and
  // carry a photo; the five Christmas homes are free to view from the street,
  // and two of them (Graziani, Fuccile) have no usable real photo yet — the
  // photo-gap test below names them, so the gap is explicit, not a silent pass.
  if(s.paid){
   assert.ok((s.summaryLine||"").includes("from $"),`${s.slug} shows a verified from-price`);
   assert.ok((s.photoUrl||"").startsWith("https://"),`${s.slug} has a photo — every place gets a related photo, never photo-less`);
  }else{
   assert.ok(!(s.summaryLine||"").includes("from $"),`${s.slug} is free — no price to show`);
  }
  assert.ok(s.description.length>40);
  assert.ok(s.goodToKnow&&s.goodToKnow.length>10);
  assert.equal(s.venueMatch,normVenueName(s.name));
  assert.equal(s.lastChecked,"2026-12-24");
  assert.ok(s.latitude!=null&&s.latitude>25&&s.latitude<27,"latitude in South Florida");
  assert.ok(s.longitude!=null&&s.longitude>-81&&s.longitude<-80,"longitude in South Florida");
  // Phase 0: every place carries a credit for its photo (except the photo-less
  // draft), a status, and — for the seasonal displays — an until date.
  if(s.slug==="fuccile-family-christmas-lights"){
   assert.equal(s.status,"draft","a photo-less place never publishes");
   assert.equal(s.photoCredit,null,"no photo, no credit");
  }else{
   assert.equal(s.status,"published");
   assert.ok((s.photoCredit||"").length>2,`${s.slug} credits its photo`);
  }
  if(s.category==="display")assert.equal(s.untilDate,"2027-01-01",`${s.slug} hides after the season`);
  else assert.equal(s.untilDate,null,`${s.slug} is not seasonal`);
 }
});

// ---- 2A-2: the four new places, each verified on its own site Dec 24, 2026 ----
test("ATTRACTION_SEED: the 2A-2 places — hours, prices, setting, photo",()=>{
 const bySlug=(s:string)=>ATTRACTION_SEED.find(x=>x.slug===s);
 const fg=bySlug("flamingo-gardens");
 assert.ok(fg);
 assert.equal(fg.name,"Flamingo Gardens");
 assert.equal(fg.town,"Davie, FL");
 assert.equal(fg.category,"garden");
 assert.ok(/^3750 S Flamingo Rd/.test(fg.address));
 assert.equal(fg.website,"https://flamingogardens.org/");
 // The garden's own visit page: daily 9:30 AM–5 PM, last entry 4 PM.
 assert.ok(fg.summaryLine.includes("9:30 AM"),`summary line should carry the 9:30 open, got: ${fg.summaryLine}`);
 assert.equal(fg.setting,"outdoor","a 60-acre garden and sanctuary is an open-air visit");
 assert.ok(fg.summaryLine.includes("from $24"),"adult $24 from the garden's own site");
 assert.ok((fg.photoUrl||"").startsWith("https://flamingogardens.org/"),"the garden's own visit-page hero");
 const mods=bySlug("museum-of-discovery-and-science");
 assert.ok(mods);
 assert.equal(mods.town,"Fort Lauderdale, FL");
 assert.equal(mods.category,"museum");
 assert.ok(/^401 SW Second St/.test(mods.address));
 assert.equal(mods.setting,"indoor","five floors of indoor exhibits");
 assert.ok(mods.summaryLine.includes("from $29.50"),"online adult $29.50 from the museum's own tickets page");
 assert.ok((mods.photoUrl||"").includes("Museum_of_Discovery_and_Science"),"the museum exterior from Wikimedia Commons (Tamanoeconomico, CC BY-SA 4.0) — the museum's own site has no usable photo");
 const zoo=bySlug("zoo-miami");
 assert.ok(zoo);
 assert.equal(zoo.town,"Miami, FL");
 assert.equal(zoo.category,"zoo");
 assert.ok(/^12400 SW 152 St/.test(zoo.address));
 assert.equal(zoo.setting,"outdoor","750 acres of open-air exhibits");
 assert.ok(zoo.summaryLine.includes("from $30"),"adult $30 from the zoo's own shop (the tickets-page crawl is stale Mar 2025)");
 assert.ok((zoo.photoUrl||"").includes("Samburu_Giraffe_Feeding_Station_at_Zoo_Miami"),"giraffes at the zoo's feeding station from Wikimedia Commons (Jedi94, CC BY-SA) — the zoo's own site has no usable photo");
 const bw=bySlug("butterfly-world");
 assert.ok(bw);
 assert.equal(bw.town,"Coconut Creek, FL");
 assert.equal(bw.category,"garden");
 assert.ok(/^3600 W Sample Rd/.test(bw.address));
 assert.equal(bw.setting,"outdoor","three massive open-air aviaries plus outdoor gardens");
 assert.ok(bw.summaryLine.includes("from $32.50"),"adult $32.50 from the park's own contact page");
 // Phase 0 (Dec 27, 2026): the old shebuystravel photo 403s, so the seed now uses
 // a Wikimedia Commons photo taken AT the park — a Morpho at Butterfly World,
 // David J. Stang, via Commons — a real photo with provenance, not a stock image.
 assert.ok((bw.photoUrl||"").includes("Morpho_didius_1zz"),"the Commons Morpho taken at Butterfly World");
 assert.equal(bw.photoSource,"commons");
 assert.ok((bw.photoCredit||"").includes("David J. Stang"),"the Commons photo is credited to its author");
});

// ---- Christmas homes (Dec 24, 2026) ----
// Residential displays the site was missing entirely (the Graziani / Davie
// coverage gap), seeded for Christmas Eve at Pedro's go. Free to view from the
// street; addresses verified (geocoded); hours are the guide's words or "not
// published", never invented. Category is "display" — seasonal displays are
// their own category (Phase 0, Dec 27, 2026); each home hides after the season
// ends (until 2027-01-01). The Fuccile Family display is a draft: no usable
// real photo could be found for it on Dec 27 — it stays out of browse until a
// real photo is stored.
test("ATTRACTION_SEED: the Christmas homes — free, outdoor, guide-verified",()=>{
 const bySlug=(s:string)=>ATTRACTION_SEED.find(x=>x.slug===s);
 const g=bySlug("graziani-family-christmas-lights");
 assert.ok(g);
 assert.equal(g.name,"Graziani Family Christmas Lights");
 assert.equal(g.town,"Pembroke Pines, FL");
 assert.equal(g.category,"display");
 assert.ok(/^2100 NW 112th Terrace/.test(g.address));
 assert.equal(g.setting,"outdoor");
 assert.equal(g.paid,false,"free to view from the street");
 assert.ok(!g.summaryLine.includes("from $"),"free — no price to show");
 assert.equal(g.untilDate,"2027-01-01","the season ends after New Year's Day");
 assert.equal(g.status,"published");
 // Hours UNVERIFIED for 2026 — the guide-reported typical window, flagged in
 // the seed and in goodToKnow, never asserted as a verified schedule.
 assert.ok(g.summaryLine.includes("6–10 PM"),`summary line carries the typical window, got: ${g.summaryLine}`);
 assert.ok((g.goodToKnow||"").includes("NOT verified for 2026"),"goodToKnow flags the hours as unverified");
 assert.ok((g.photoUrl||"").includes("i.ytimg.com/vi/HYnTOk1ktNs/hq2.jpg"),"frame from the Dec 2026 YouTube Shorts walkthrough of the actual display");
 const b=bySlug("barbusca-house");
 assert.ok(b);
 assert.equal(b.town,"Oakland Park, FL");
 assert.ok(/^100 NE 57th Street/.test(b.address));
 assert.equal(b.setting,"outdoor");
 assert.equal(b.paid,false);
 assert.ok(b.summaryLine.includes("6–10 PM"),`summary line carries the guide's window, got: ${b.summaryLine}`);
 assert.ok((b.photoUrl||"").includes("barbusca-house-oakland-park"),"the guide's own photo of the actual house");
 const f=bySlug("fuccile-family-christmas-lights");
 assert.ok(f);
 assert.equal(f.town,"Dania Beach, FL");
 assert.ok(/^306 SE 6th St/.test(f.address));
 assert.equal(f.paid,false);
 assert.ok(f.summaryLine.includes("not published"),"the summary line is honestly unpublished");
 assert.equal(f.photoUrl,null,"no usable real photo yet — see the photo-gap test");
 assert.equal(f.status,"draft","no photo, no publish — the gate case");
 assert.equal(f.untilDate,"2027-01-01");
 const m=bySlug("macek-family-christmas-lights");
 assert.ok(m);
 assert.equal(m.town,"Pompano Beach, FL");
 assert.ok(/^2700 SE 6th Street/.test(m.address));
 assert.equal(m.paid,false);
 assert.ok((m.photoUrl||"").includes("macek-family"),"the guide's own photo of the actual house");
 const h=bySlug("holiday-house-ne-38th-street");
 assert.ok(h);
 assert.equal(h.town,"Oakland Park, FL");
 assert.ok(/^798 NE 38th St/.test(h.address));
 assert.equal(h.paid,false);
 assert.ok((h.photoUrl||"").includes("holiday-house-oakland-park"),"the guide's own photo of the actual house");
 for(const s of [g,b,f,m,h]){
  assert.equal(s!.category,"display","Christmas homes are seasonal displays");
  assert.equal(s!.untilDate,"2027-01-01","every home hides after the season");
  assert.equal(s!.venueMatch,normVenueName(s!.name));
  assert.equal(s!.lastChecked,"2026-12-24");
  assert.ok(s!.latitude!=null&&s!.latitude>25&&s!.latitude<27,"latitude in South Florida");
  assert.ok(s!.longitude!=null&&s!.longitude>-81&&s!.longitude<-80,"longitude in South Florida");
 }
});

// ---- The photo gap, named, not hidden ----
// Fuccile seeds photo-less: the guide carries no photo of the house,
// Instagram CDN links expire, and there is no Commons photo. A stock or
// unrelated substitute is never the answer (Pedro's rule: the photo must be
// related). seedAttractions backfills photo_url when a real photo is added.
test("ATTRACTION_SEED: Fuccile is the one photo-less home, a named gap",()=>{
 for(const slug of ["fuccile-family-christmas-lights"]){
  const s=ATTRACTION_SEED.find(x=>x.slug===slug);
  assert.ok(s,`${slug} seeded`);
  assert.equal(s.photoUrl,null,`${slug} is photo-less — a known gap, not a silent pass`);
  assert.equal(s.paid,false,`${slug} is free to view`);
  assert.equal(s.status,"draft",`${slug} is a draft — a photo-less place never publishes`);
 }
 // Every other seed carries a photo.
 for(const s of ATTRACTION_SEED){
  if(s.slug==="fuccile-family-christmas-lights")continue;
  assert.ok((s.photoUrl||"").startsWith("https://"),`${s.slug} has a photo`);
 }
});

// ---- The table lives in schema.ts (not on venues) ----
// Phase 0 (Dec 27, 2026): the copied hours/price fields are gone — the table
// carries a summary line, the official hours link, a photo credit and source, a
// draft/published status, a seasonal until date, and a photo status. Nothing
// auto-drops: a blocked source flags the place, it never removes it.
test("schema.ts creates the attractions table; venues gains no attraction columns",()=>{
 const schema=readFileSync(new URL("../lib/schema.ts",import.meta.url),"utf8");
 assert.ok(schema.includes("create table if not exists attractions("),"attractions table DDL present");
 assert.ok(schema.includes("summary_line text"),"summary line column");
 assert.ok(schema.includes("hours_url text"),"official hours link column");
 assert.ok(schema.includes("photo_credit text"),"photo credit column");
 assert.ok(schema.includes("photo_source text"),"photo source column");
 assert.ok(schema.includes("status text not null default 'published'"),"draft/published status");
 assert.ok(schema.includes("until_date date"),"seasonal until date");
 assert.ok(schema.includes("photo_status text"),"photo status column");
 assert.ok(schema.includes("drop column if exists hours"),"the copied hours field is dropped");
 assert.ok(schema.includes("drop column if exists price_text"),"the copied price field is dropped");
 assert.ok(!/alter table venues add column if not exists (hours|price_text|category|last_checked)/.test(schema),"no attraction columns on venues");
});

// ---- The page route wires the loader and the one hours-and-admission fact ----
test("app/places/[slug]/page.tsx loads the attraction and shows admission + upcoming events",()=>{
 const page=readFileSync(new URL("../app/places/[slug]/page.tsx",import.meta.url),"utf8");
 assert.ok(page.includes("loadAttraction("),"page loads the attraction");
 assert.ok(page.includes("Hours & admission"),"page shows the one hours-and-admission fact");
 assert.ok(page.includes("summaryLine"),"page reads the summary line");
 assert.ok(page.includes("See official hours & prices"),"page links to the official hours page");
 assert.ok(page.includes("Photo: ${a.photoCredit}"),"page credits the photo");
 assert.ok(page.includes("Upcoming events here"),"page lists upcoming events here");
 assert.ok(!page.includes("loadEvent("),"place page never loads an event as the subject");
});

// ---- Browse (2B): categories, proximity order, visitor location ----
// The browse is one scroll ordered by proximity (Pedro Dec 24: "same like events
// but by proximity"), with category chips as filters, not tabs. Phase 0
// (Dec 27, 2026): the eight merged categories — near-pairs merged from the
// start, so no place has nowhere to go.
test("PLACE_CATEGORIES: the eight merged categories, and categoryLabel names them",()=>{
 assert.deepEqual(PLACE_CATEGORIES.map(c=>c.key),["farm","garden","museum","zoo","water","park","beach","display"]);
 assert.equal(categoryLabel("farm"),"Farms");
 assert.equal(categoryLabel("garden"),"Gardens");
 assert.equal(categoryLabel("museum"),"Museums & historic sites");
 assert.equal(categoryLabel("zoo"),"Zoos & aquariums");
 assert.equal(categoryLabel("water"),"Water & theme parks");
 assert.equal(categoryLabel("park"),"Parks & nature");
 assert.equal(categoryLabel("beach"),"Beaches");
 assert.equal(categoryLabel("display"),"Seasonal displays");
 assert.equal(categoryLabel("vineyard"),"Vineyard");
});

test("sortPlacesByDistance: nearest first, no-distance last, stable otherwise",()=>{
 const a={slug:"a",miles:12.4},b={slug:"b",miles:null},c={slug:"c",miles:2.1},d={slug:"d",miles:undefined},e={slug:"e",miles:2.1};
 assert.deepEqual(sortPlacesByDistance([a,b,c,d,e]).map(x=>x.slug),["c","e","a","b","d"]);
 assert.deepEqual(sortPlacesByDistance([]),[]);
});

test("visitorFromHeaders: Vercel edge headers, null when absent or zero",()=>{
 const ok=new Headers({"x-vercel-ip-latitude":"26.15","x-vercel-ip-longitude":"-80.29"});
 assert.deepEqual(visitorFromHeaders(ok),{lat:26.15,lng:-80.29});
 assert.equal(visitorFromHeaders(new Headers({})),null);
 assert.equal(visitorFromHeaders(new Headers({"x-vercel-ip-latitude":"0","x-vercel-ip-longitude":"0"})),null);
 assert.equal(visitorFromHeaders(new Headers({"x-vercel-ip-latitude":"abc","x-vercel-ip-longitude":"-80.29"})),null);
});

test("DEFAULT_VISITOR: the site's default location (Sunrise, DEFAULT_ZIP 33326)",()=>{
 assert.deepEqual(DEFAULT_VISITOR,{lat:26.16697,lng:-80.25659});
});

// ---- The 2B journey is wired: nav, browse, search group, city section, back button ----
test("browse page: lists attractions, orders by proximity, filters by category chip",()=>{
 const page=readFileSync(new URL("../app/places/page.tsx",import.meta.url),"utf8");
 assert.ok(page.includes("listAttractions("),"browse loads the attractions");
 assert.ok(page.includes("sortPlacesByDistance("),"browse orders nearest first");
 assert.ok(page.includes("milesToPlace("),"browse computes distance from the visitor");
 // The browse resolves the origin the same way Events does (visitorFromOrigin:
 // lat/lng or the searched ZIP from the link, else the edge, else Sunrise) —
 // it used to read only the edge, so a ZIP searched on the home page was
 // ignored and Tinez read 39.0 mi from the IP location.
 assert.ok(page.includes("visitorFromOrigin("),"browse resolves the shared origin");
 assert.ok(page.includes('zip?:string;lat?:string;lng?:string'),"browse accepts the origin on the URL");
 assert.ok(page.includes("originQuery("),"browse carries the resolved origin onward");
 assert.ok(page.includes("origin={originQs||undefined}"),"browse cards carry the origin to the detail page");
 assert.ok(page.includes("withOrigin("),"category chips keep the origin");
 assert.ok(!page.includes("visitorFromHeaders("),"browse no longer reads the edge directly");
 assert.ok(page.includes("PLACE_CATEGORIES"),"browse renders the category chips");
 assert.ok(page.includes("PlaceCard"),"browse renders place cards");
 assert.ok(!page.includes("loadEvent("),"browse never loads events");
 // Phase 0 (Dec 27, 2026): the copy names the area instead of hard-coding
 // South Florida, and the distance filter is honest outside it.
 assert.ok(page.includes("nearestTown("),"browse names the visitor's area");
 assert.ok(page.includes("No places near you yet."),"browse is honest outside the distance");
 assert.ok(page.includes("DEFAULT_PLACE_RADIUS_MI"),"browse defaults the distance filter");
 assert.ok(!page.includes("Places to go any day in South Florida"),"browse no longer hard-codes South Florida");
});

test("search API: places match by name, with distance when the visitor is known",()=>{
 const route=readFileSync(new URL("../app/api/places/route.ts",import.meta.url),"utf8");
 assert.ok(route.includes("searchAttractions("),"route searches places by name");
 assert.ok(route.includes("milesToPlace("),"route adds distance when lat/lng are given");
});

// Full integration (Dec 24): the Places tab is a full results view, not a keyword
// search — with no keyword it shows the nearby places, nearest first, so it
// works after a ZIP or location search too. A short keyword (<2 chars) is treated
// the same as no keyword.
test("places API: nearby when no keyword, proximity-ordered, filters applied",()=>{
 const route=readFileSync(new URL("../app/api/places/route.ts",import.meta.url),"utf8");
 assert.ok(route.includes("listAttractions()"),"no keyword falls back to nearby places");
 assert.ok(route.includes("searchAttractions("),"a keyword still searches by name");
 assert.ok(route.includes("sortPlacesByDistance("),"matches order nearest first");
 // The origin resolution lives in one place now (visitorFromOrigin in
 // lib/attractions.ts): lat/lng when sent, else the searched ZIP, else the
 // edge, else Sunrise. The route used to parse missing lat/lng with
 // Number(null) — which is 0 — so a ZIP-only fetch measured from (0,0),
 // 5,626 mi away, and the radius hid every place.
 assert.ok(route.includes("visitorFromOrigin("),"route resolves the shared origin");
 assert.ok(!route.includes("Number(p.get(\"lat\"))"),"route no longer parses missing lat/lng as 0");
 const lib=readFileSync(new URL("../lib/attractions.ts",import.meta.url),"utf8");
 assert.ok(lib.includes("zipCoords("),"a searched ZIP resolves the same way events resolve it");
 assert.ok(lib.includes("visitorFromHeaders("),"edge location when no coords or ZIP");
 assert.ok(lib.includes("DEFAULT_VISITOR"),"default location fallback");
 assert.ok(route.includes("placeMatchesFilters"),"filters apply after the match");
});

test("home search: Events / Places tabs switch the results, never interleaved",()=>{
 const home=readFileSync(new URL("../app/page.tsx",import.meta.url),"utf8");
 assert.ok(home.includes("/api/places?"),"home fetches matching places on search");
 assert.ok(home.includes("resultTab"),"home has an Events/Places tab state");
 assert.ok(home.includes('role="tablist"'),"tabs are a tablist");
 assert.ok(home.includes('t("Events")'),"Events tab label");
 assert.ok(!home.includes("placesGroup"),"the below-the-feed Places group is gone");
 // The two lists render in separate branches: the events grid only under the
 // events tab, the place cards only under the places tab — never together.
 assert.ok(home.includes('{resultTab==="events"&&<>'),"events branch is gated on the tab");
 assert.ok(home.includes('{resultTab==="places"&&<div'),"places branch is gated on the tab");
 assert.ok(home.includes("No places match that search."),"places tab has an empty state");
});

test("tabs sit centered in the band, letters dead-center in each pill",()=>{
 const home=readFileSync(new URL("../app/page.tsx",import.meta.url),"utf8");
 const css=readFileSync(new URL("../app/globals.css",import.meta.url),"utf8");
 // The switch is wrapped in a centering flex row, so the compact pill sits in the
 // middle of the band instead of left-aligned.
 assert.ok(home.includes('className="resultTabsWrap"'),"switch has a centering wrapper");
 assert.ok(home.indexOf('className="resultTabsWrap"')<home.indexOf('className="modeTabs resultTabs"'),"wrapper holds the switch");
 assert.ok(css.includes(".resultTabsWrap{display:flex;justify-content:center;padding-top:12px}"),"wrapper centers the pill");
 // Vertically centered too: the wrapper's top padding matches the gap below the
 // switch (modeTabs 6px bottom margin collapsed against the filter card's
 // 12px base / 14px desktop top margin), so the switch sits in the middle of
 // the band instead of flush against the search bar.
 assert.ok(css.includes("@media(min-width:720px){.resultTabsWrap{padding-top:14px}}"),"desktop top padding matches the filter card margin");
 assert.ok(css.includes(".filterCard{margin-top:12px;"),"filter card base top margin is 12px");
 assert.ok(css.includes(".filterCard{padding:18px 20px;margin-top:14px}"),"filter card desktop top margin is 14px");
 // Text centering is scoped to this switch only: explicit flex centering plus a
 // tight line-height, so the letters sit dead-center in each pill.
 assert.ok(css.includes(".resultTabs button{display:inline-flex;align-items:center;justify-content:center;line-height:1}"),"switch buttons center their text");
 // The shared .modeTabs button rule is untouched — the All / Popular / Favorites
 // row keeps exactly the style it had.
 assert.ok(css.includes(".modeTabs button{border:0;background:transparent;padding:9px 18px;border-radius:999px;font-weight:800;font-size:14px;color:#4b5563;cursor:pointer;white-space:nowrap}"),"shared modeTabs button rule unchanged");
 assert.ok(home.includes('{t(resultTab==="places"?"All places":"All events")}'),"first mode button switches label per tab (All places / All events)");
 assert.ok(home.includes("🔥 {t(\"Popular\")}")&&home.includes("❤️ {t(\"Favorites\")}"),"Popular/Favorites buttons markup unchanged");
});

test("Events / Places switch is full-width with 44px pills on mobile",()=>{
 const css=readFileSync(new URL("../app/globals.css",import.meta.url),"utf8");
 // On a phone the switch was a narrow shrink-to-fit track (~100px wide, 13px
 // text, ~31px pills) next to the full-width All / Popular / Favorites row —
 // it read as tiny. Mobile only, the switch fills the band with 44px pills
 // and 15px labels; the labels stay dead-center via the .resultTabs button
 // flex centering. Desktop and the mode row keep exactly the style they had.
 assert.ok(css.includes(`@media(max-width:540px){
  .resultTabs{flex:1}
  .resultTabs button{flex:1 1 0;min-width:0;height:44px;padding:0 8px;font-size:15px}
}`),"mobile switch is full-width, 44px pills, 15px labels");
 assert.ok(css.includes(".modeTabs button{border:0;background:transparent;padding:9px 18px;border-radius:999px;font-weight:800;font-size:14px;color:#4b5563;cursor:pointer;white-space:nowrap}"),"shared modeTabs button rule unchanged");
 assert.ok(css.includes(".resultTabs button{display:inline-flex;align-items:center;justify-content:center;line-height:1}"),"switch buttons still center their text");
});

test("header pills: EN, Sign in, Create event share one height, text centered",()=>{
 const css=readFileSync(new URL("../app/globals.css",import.meta.url),"utf8");
 // All three header pills are a fixed 36px like .langBtn was already — the
 // Create button used to be padding-driven and ~3px taller than the other two,
 // so the row looked crooked.
 assert.ok(css.includes(".langBtn{display:inline-flex;align-items:center;gap:5px;height:36px;padding:0 11px;"),"langBtn rule unchanged, still the 36px pattern");
 assert.ok(css.includes(".meLink{display:inline-flex;align-items:center;gap:6px;color:var(--ink);text-decoration:none;font-weight:800;font-size:14px;height:36px;padding:0 12px;"),"Sign in pill is a fixed 36px");
 assert.ok(css.includes(".createBtn{background:var(--ink);color:#fff;text-decoration:none;font-weight:800;font-size:14px;height:36px;padding:0 14px;"),"Create button is a fixed 36px");
 // Tight line-height on the pill text, so the letters sit dead-center instead of
 // riding low on the inherited line-height. Scoped to the header pills only,
 // and it skips the reply badge, which centers on its own line-height:18px.
 assert.ok(css.includes(".createBtn>span,.meLink>span:not(.replyDot),.langBtn>span{line-height:1}"),"header pill text has line-height:1");
 // The signed-in avatar fits the fixed height: 36px minus 4px padding and the
 // 1px border leaves 26px, so the avatar/initial shrank 28px to 26px.
 assert.ok(css.includes(".meLink.signed img{width:26px;height:26px;"),"signed avatar fits the 36px pill");
 assert.ok(css.includes(".meLink .initial{width:26px;height:26px;"),"signed initial fits the 36px pill");
 // The shared .modeTabs button rule is untouched — the All / Popular / Favorites
 // row keeps exactly the style it had.
 assert.ok(css.includes(".modeTabs button{border:0;background:transparent;padding:9px 18px;border-radius:999px;font-weight:800;font-size:14px;color:#4b5563;cursor:pointer;white-space:nowrap}"),"shared modeTabs button rule unchanged");
});

test("places count is a results heading, same as the Events side",()=>{
 const home=readFileSync(new URL("../app/page.tsx",import.meta.url),"utf8");
 const placesAt=home.indexOf('{resultTab==="places"&&<div');
 const headAt=home.indexOf('className="resultsHead"',placesAt);
 assert.ok(headAt>placesAt,"places branch renders a resultsHead");
 assert.ok(home.indexOf('{t("NEAR {place}",{place:where}).toUpperCase()}</div><h2>{placeMode==="fav"?',placesAt)>placesAt,"places heading has the kicker + count like Events");
 assert.ok(home.indexOf('placesShown.length===1?t("1 place")',placesAt)>placesAt,"places heading counts like Events");
 assert.ok(!home.includes('<p className="muted">{places.length'),"the hanging small count label is gone");
});

test("new strings are translated (Events, No places match, See all places, All places, favorite places, Phase 0 copy)",()=>{
 for(const s of ["Events","No places match that search.","See all places","All places","1 favorite place","{n} favorite places","No favorite places yet.","Places to go any day near {place} — farms, gardens, museums, zoos and more, nearest first.","No places near you yet.","Nothing on today? Go here","No events nearby today — these places are open and worth a visit.","Hours & admission","See official hours & prices","Museums & historic sites","Zoos & aquariums","Water & theme parks","Parks & nature","Beaches","Seasonal displays"]){
  assert.ok(ES[s],`ES missing ${s}`);
  assert.ok(RU[s],`RU missing ${s}`);
 }
});

test("city pages: 'Places to go in <Town>' under the dated listings",()=>{
 const city=readFileSync(new URL("../app/today/CityDay.tsx",import.meta.url),"utf8");
 assert.ok(city.includes("Places to go in"),"city page has the places section");
 assert.ok(city.includes("PlaceCard"),"city section renders place cards");
 assert.ok(city.indexOf("Places to go in")>city.lastIndexOf("events.map("),"places section is under the dated listings");
 const route=readFileSync(new URL("../app/today/[city]/page.tsx",import.meta.url),"utf8");
 assert.ok(route.includes("listAttractionsByTown("),"city route loads the town's places");
});

test("nav + back: no Places in the header nav, place page goes back to Places",()=>{
 const header=readFileSync(new URL("../app/components/SiteHeader.tsx",import.meta.url),"utf8");
 assert.ok(!header.includes('href="/places"'),"SiteHeader no longer links to Places");
 const home=readFileSync(new URL("../app/page.tsx",import.meta.url),"utf8");
 assert.ok(!home.includes('className="navLink" href="/places"'),"home header has no Places link");
 assert.ok(home.includes('href={placeOrigin?`/places?${placeOrigin}`:"/places"}>{t("See all places")}'),"home links to Places only from the tab results, carrying the origin");
 assert.equal(home.split('`/places?${placeOrigin}`').length-1,1,"home has exactly one /places link");
 const page=readFileSync(new URL("../app/places/[slug]/page.tsx",import.meta.url),"utf8");
 assert.ok(page.includes('href="/places"'),"place page goes back to Places");
 assert.ok(page.includes("Back to places"),"place page back button says so");
});

// ---- Hours parsing (full integration, Dec 24) ----
// WHEN / TIME filter places by the place's own hours: open on that day, open in
// that time bucket. The summary line carries the hours ("Tue–Sun 10 AM–5 PM ·
// from $13"), so the parser is forgiving — and anything it cannot read fails
// open, never hides a place. Shape: one merged day set + one open/close window.
const TINEZ="Tue–Sun 10 AM–5 PM · from $13";
const D=(ymd:string)=>new Date(ymd+"T12:00:00");
test("parseHours: Tinez Farms summary line — Tue–Sun 10–5, closed Monday",()=>{
 const p=parseHours(TINEZ);
 assert.ok(p,"parses");
 assert.deepEqual([...(p.days||[])].sort(),[0,2,3,4,5,6]);
 assert.equal(p.openMin,600);
 assert.equal(p.closeMin,1020);
 assert.equal(isOpenOn(p,D("2026-12-28")),false,"Mon Dec 28 closed");
 assert.equal(isOpenOn(p,D("2026-12-29")),true,"Tue Dec 29 open");
 assert.equal(isOpenOn(p,D("2027-01-03")),true,"Sun Jan 3 open");
 assert.equal(isOpenDuring(p,2,"morning"),true,"Tue morning overlaps 10 AM open");
 assert.equal(isOpenDuring(p,2,"afternoon"),true,"Tue afternoon overlaps");
 assert.equal(isOpenDuring(p,2,"evening"),false,"Tue evening: closes 5 PM, bucket starts 5 PM");
 assert.equal(isOpenDuring(p,1,"morning"),false,"Monday closed all day");
});
test("parseHours: daily, weekends, wrap-around ranges, 24 hours, unreadable",()=>{
 const daily=parseHours("Daily 9 AM–6 PM");
 assert.ok(daily);assert.deepEqual([...(daily.days||[])].sort(),[0,1,2,3,4,5,6]);
 assert.equal(daily.openMin,540);assert.equal(daily.closeMin,1080);
 const wknd=parseHours("Weekends 10 AM–4 PM");
 assert.ok(wknd);assert.deepEqual([...(wknd.days||[])].sort(),[0,6]);
 assert.equal(isOpenOn(wknd,D("2026-12-25")),false,"Friday not a weekend");
 assert.equal(isOpenOn(wknd,D("2026-12-26")),true,"Saturday open");
 const wrap=parseHours("Fri–Mon 10 AM–5 PM");
 assert.ok(wrap);assert.deepEqual([...(wrap.days||[])].sort(),[0,1,5,6]);
 const all=parseHours("Open 24 hours");
 assert.ok(all);assert.equal(all.openMin,0);assert.equal(all.closeMin,1440);
 assert.equal(isOpenDuring(all,3,"evening"),true,"24 hours open in the evening");
 const two=parseHours("Mon–Fri 9 AM–5 PM; Sat 10 AM–2 PM");
 assert.ok(two);assert.deepEqual([...(two.days||[])].sort(),[1,2,3,4,5,6]);
 // One merged window: the first time seen (9–5) stands for the whole place.
 assert.equal(isOpenDuring(two,6,"afternoon"),true,"Sat is an open day, merged window overlaps noon–5 PM");
 assert.equal(isOpenDuring(two,6,"evening"),false,"merged window closes 5 PM, evening starts 5 PM");
 assert.equal(parseHours("Hours vary by season — check website"),null,"unreadable hours fail open");
 assert.equal(parseHours(null),null,"no hours at all");
 assert.equal(parseHours(""),null,"blank hours");
});
test("parseHours: the 2A-2 hours — Flamingo 9:30, MODS Sunday noon, Butterfly World Sunday open",()=>{
 const fg=parseHours("Daily 9:30 AM–5 PM; last entry 4 PM; closed Thanksgiving & Christmas Day");
 assert.ok(fg);assert.deepEqual([...(fg.days||[])].sort(),[0,1,2,3,4,5,6]);
 assert.equal(fg.openMin,570);assert.equal(fg.closeMin,1020);
 const mods=parseHours("Mon–Sat 10 AM–5 PM; Sun 12 PM–5 PM; closed Thanksgiving");
 assert.ok(mods);assert.deepEqual([...(mods.days||[])].sort(),[0,1,2,3,4,5,6]);
 assert.equal(mods.openMin,600);assert.equal(mods.closeMin,1020);
 // Sunday opens at noon, but the parser keeps one merged window (10–5) for the
 // whole place — the same documented limit as the two-window test above.
 assert.equal(isOpenDuring(mods,0,"morning"),true,"merged window overlaps the morning bucket");
 const zoo=parseHours("Daily 10 AM–5 PM; last ticket 4 PM; Christmas Day 12 PM–5 PM, Thanksgiving 10 AM–3 PM");
 assert.ok(zoo);assert.deepEqual([...(zoo.days||[])].sort(),[0,1,2,3,4,5,6]);
 assert.equal(zoo.openMin,600);assert.equal(zoo.closeMin,1020);
 const bw=parseHours("Mon–Sat 9 AM–5 PM; Sun 11 AM–5 PM; last entry 4 PM");
 assert.ok(bw);assert.deepEqual([...(bw.days||[])].sort(),[0,1,2,3,4,5,6]);
 assert.equal(bw.openMin,540);assert.equal(bw.closeMin,1020);
 // The Easter Sunday trap: "closed Easter Sunday" in the hours text would read
 // as closed every Sunday — so the holiday closure lives in goodToKnow, and
 // Sunday stays open here. Sun Dec 27, 2026 is a Sunday.
 assert.equal(isOpenOn(bw,D("2026-12-27")),true,"Sunday open 11 AM–5 PM");
 assert.equal(parseHours("Mon–Sat 9 AM–5 PM; Sun 11 AM–5 PM; closed Easter Sunday")?.days?.includes(0),false,"a closed-<weekday> clause would wrongly close every Sunday");
});
test("TIME_BUCKETS match the event TIME filter windows",()=>{
 assert.deepEqual(TIME_BUCKETS.morning,{start:0,end:720});
 assert.deepEqual(TIME_BUCKETS.afternoon,{start:720,end:1020});
 assert.deepEqual(TIME_BUCKETS.evening,{start:1020,end:1440});
});

// ---- rangeDays: the WHEN control's dates, in Eastern time ----
test("rangeDays: today, tomorrow, weekend, picked day",()=>{
 const thu=new Date("2026-12-24T15:00:00-05:00"); // Thursday
 assert.deepEqual(rangeDays("today",thu),["2026-12-24"]);
 assert.deepEqual(rangeDays("tomorrow",thu),["2026-12-25"]);
 assert.deepEqual(rangeDays("weekend",thu),["2026-12-26","2026-12-27"]);
 assert.deepEqual(rangeDays("2026-12-31",thu),["2026-12-31"]);
 const sat=new Date("2026-12-26T15:00:00-05:00");
 assert.deepEqual(rangeDays("weekend",sat),["2026-12-26","2026-12-27"],"Saturday is this weekend, not next");
 const sun=new Date("2026-12-27T15:00:00-05:00");
 assert.deepEqual(rangeDays("weekend",sun),["2027-01-02","2027-01-03"],"Sunday rolls to next weekend");
 const late=new Date("2026-12-24T02:00:00Z"); // 9 PM EST Dec 23
 assert.deepEqual(rangeDays("today",late),["2026-12-23"],"Eastern, not UTC");
});

// ---- placeMatchesFilters: every filter, and the fail-open rules ----
const FARM={summaryLine:TINEZ,miles:8,paid:true,category:"farm",setting:"outdoor"};
test("placeMatchesFilters: radius, admission, category, day, time",()=>{
 assert.equal(placeMatchesFilters(FARM,{}),true,"no filters, matches");
 assert.equal(placeMatchesFilters(FARM,{radius:5}),false,"8 mi is outside 5 mi");
 assert.equal(placeMatchesFilters(FARM,{radius:10}),true,"8 mi is inside 10 mi");
 assert.equal(placeMatchesFilters(FARM,{paid:"free"}),false,"a paid farm is not Free");
 assert.equal(placeMatchesFilters(FARM,{paid:"paid"}),true);
 assert.equal(placeMatchesFilters(FARM,{cats:["garden"]}),false,"wrong category");
 assert.equal(placeMatchesFilters(FARM,{cats:["farm","garden"]}),true);
 assert.equal(placeMatchesFilters(FARM,{days:["2026-12-28"]}),false,"closed Monday");
 assert.equal(placeMatchesFilters(FARM,{days:["2026-12-28","2026-12-29"]}),true,"open on any listed day");
 assert.equal(placeMatchesFilters(FARM,{days:["2026-12-29"],time:"evening"}),false,"closed by 5 PM");
 assert.equal(placeMatchesFilters(FARM,{days:["2026-12-29"],time:"morning"}),true,"open 10 AM, morning bucket");
 assert.equal(placeMatchesFilters(FARM,{time:"evening"}),false,"no day given: closed in the evening every day it is open");
 assert.equal(placeMatchesFilters(FARM,{time:"morning"}),true,"no day given: open in the morning on its open days");
 assert.equal(placeMatchesFilters({...FARM,summaryLine:null},{days:["2026-12-28"],time:"evening"}),true,"unknown hours never hide a place");
 assert.equal(placeMatchesFilters({...FARM,miles:null},{radius:5}),true,"unknown distance never hides a place");
 // Setting (Indoor/Outdoor): the farm is outdoor per its own site.
 assert.equal(placeMatchesFilters(FARM,{setting:"outdoor"}),true,"the farm is outdoor");
 assert.equal(placeMatchesFilters(FARM,{setting:"indoor"}),false,"an outdoor farm is not Indoor");
 assert.equal(placeMatchesFilters(FARM,{setting:"Any"}),true,"Any matches everything");
 assert.equal(placeMatchesFilters({...FARM,setting:"indoor"},{setting:"indoor"}),true);
 assert.equal(placeMatchesFilters({...FARM,setting:"both"},{setting:"indoor"}),true,"both counts for either side");
 assert.equal(placeMatchesFilters({...FARM,setting:"both"},{setting:"outdoor"}),true);
 assert.equal(placeMatchesFilters({...FARM,setting:null},{setting:"indoor"}),true,"unknown setting never hides a place");
});

// ---- Seed: Tinez Farms is outdoor (its own site: an open-air farm) ----
// A place seeded photo-less (MODS and Zoo Miami were) picks the photo up later:
// seedAttractions backfills photo_url where it is still null, and
// loadAttraction's self-heal downloads it on the next page load.
test("seedAttractions backfills photo_url for rows seeded photo-less",()=>{
 const src=readFileSync(new URL("../lib/attractions.ts",import.meta.url),"utf8");
 assert.ok(src.includes("update attractions set photo_url=$1"),"photo backfill present");
 assert.ok(src.includes("photo_url is null"),"backfill only fills null photo_url, never overwrites a curated photo");
});

// ---- Phase 0 (Dec 27, 2026): the photo gate, the admin editor, the quiet day ----
// The browse gate is one shared filter: published, a stored photo, and — for a
// seasonal display — still inside the season. The seed backfills the Phase 0
// fields on existing rows, and records whether the photo store worked.
test("seedAttractions backfills the Phase 0 fields and records the photo outcome",()=>{
 const src=readFileSync(new URL("../lib/attractions.ts",import.meta.url),"utf8");
 assert.ok(src.includes("summary_line=coalesce(summary_line,$1)"),"summary line backfill fills only nulls");
 assert.ok(src.includes("photo_status='stored'"),"a stored photo records its outcome");
 assert.ok(src.includes("failed: ${"),"a failed photo records the reason");
 assert.ok(src.includes("PUBLISHED_SQL"),"the browse gate is one shared filter");
 assert.ok(src.includes("until_date is null or until_date>=current_date"),"a seasonal display hides after its until date");
 assert.ok(src.includes("status='draft'"),"a photo-less seed row is a draft, never published");
});
test("quiet day: fewer than three events today, within the set distance",()=>{
 assert.equal(QUIET_DAY_MAX_EVENTS,3);
 assert.equal(DEFAULT_PLACE_RADIUS_MI,25);
 assert.equal(nearestTown(undefined,undefined),"Sunrise, FL");
 assert.equal(nearestTown(26.15,-80.29),"Sunrise, FL");
 assert.equal(nearestTown(40.73,-73.99),"New York, NY");
});
test("home page: the quiet-day slot suggests places when today is quiet",()=>{
 const home=readFileSync(new URL("../app/page.tsx",import.meta.url),"utf8");
 assert.ok(home.includes("Nothing on today? Go here"),"quiet-day heading");
 assert.ok(home.includes("QUIET_DAY_MAX_EVENTS"),"quiet day uses the shared threshold");
 assert.ok(home.includes('view==="all"&&range==="today"'),"quiet day is today, all-events only");
 assert.ok(home.includes("places.slice(0,4)"),"quiet day shows a few nearby places");
 assert.ok(home.includes("No events nearby today"),"quiet day explains why places are showing");
 // The slot sits below the event grid, inside the events fragment — never
 // mixed among the event cards.
 assert.ok(home.indexOf("Nothing on today? Go here")>home.indexOf("shown.map("),"quiet day renders after the event grid");
});
test("admin places route: test, save and re-verify, with the photo gate",()=>{
 const route=readFileSync(new URL("../app/api/admin/places/route.ts",import.meta.url),"utf8");
 assert.ok(route.includes("requireAdmin("),"admin only");
 assert.ok(route.includes("b?.test"),"test mode fetches the photo without saving");
 assert.ok(route.includes("b?.reverify"),"re-verify re-fetches the stored photo");
 assert.ok(route.includes("saved as a draft"),"a place without a stored photo saves as a draft");
 assert.ok(route.includes("on conflict(slug) do update"),"upsert by slug");
 assert.ok(route.includes("PLACE_CATEGORIES"),"category is validated against the eight");
 assert.ok(route.includes("isAttractionSlug"),"slug is validated");
});
test("admin page: the Places editor lists places with their photo status",()=>{
 const admin=readFileSync(new URL("../app/admin/page.tsx",import.meta.url),"utf8");
 assert.ok(admin.includes("/api/admin/places"),"admin loads the places");
 assert.ok(admin.includes("Test photo"),"editor tests the photo before saving");
 assert.ok(admin.includes("Re-verify photo"),"editor re-verifies a stored photo");
 assert.ok(admin.includes("Save place"),"editor saves a place");
 assert.ok(admin.includes("PLACE_CATEGORIES"),"editor offers the eight categories");
});
test("seed: Tinez Farms setting is outdoor",()=>{
 assert.equal(ATTRACTION_SEED[0].slug,"tinez-farms");
 assert.equal(ATTRACTION_SEED[0].setting,"outdoor","the farm's own site presents the visit as open-air");
});
test("seed: the 2A-2 settings — MODS indoor, the other three outdoor",()=>{
 const bySlug=(s:string)=>ATTRACTION_SEED.find(x=>x.slug===s);
 assert.equal(bySlug("flamingo-gardens")?.setting,"outdoor");
 assert.equal(bySlug("museum-of-discovery-and-science")?.setting,"indoor");
 assert.equal(bySlug("zoo-miami")?.setting,"outdoor");
 assert.equal(bySlug("butterfly-world")?.setting,"outdoor");
});

// ---- /api/places accepts the filter params; q is optional (nearby when absent) ----
test("places API: radius/paid/cat/days/time/setting params, optional q",()=>{
 const route=readFileSync(new URL("../app/api/places/route.ts",import.meta.url),"utf8");
 for(const param of ['p.get("radius")','p.get("paid")','p.get("cat")','p.get("days")','p.get("time")','p.get("setting")'])assert.ok(route.includes(param),`route reads ${param}`);
 assert.ok(route.includes("placeMatchesFilters"),"route filters with placeMatchesFilters");
 assert.ok(route.includes("listAttractions()"),"no keyword falls back to nearby places");
 assert.ok(route.includes('p.get("zip")'),"route takes the searched ZIP when no precise coords");
});

// ---- Home page: tabs in the band under the search bar, filters shared ----
test("home page: tabs always shown with results, filter card shared by both tabs",()=>{
 const home=readFileSync(new URL("../app/page.tsx",import.meta.url),"utf8");
 assert.ok(!home.includes("{query.trim()&&<div className=\"modeTabs\""),"tabs are not gated on a typed keyword");
 assert.ok(home.includes("loadPlaces()"),"dedicated places loader");
 assert.ok(home.includes("placeCats"),"places keep their own category state");
 assert.ok(home.includes("placePaid"),"places keep their own admission state");
 assert.ok(home.includes("rangeDays(range)"),"places use the WHEN range");
 assert.equal((home.match(/\{resultTab==="events"&&<>/g)||[]).length,2,"two events-only fragments left: the dated results, and the three More-filters toggles (the mode row and the Setting row are on both tabs)");
 // More filters is on both tabs now: the button is not gated to events, the panel
 // opens on either tab with the Setting row, and only the three toggles stay
 // event-only (Drop-in / En Español / Seniors have no place data). The badge on
 // Places counts Setting alone.
 assert.ok(!home.includes('resultTab==="events"&&<button className={`moreBtn'),"More filters button is on both tabs");
 assert.ok(home.includes('{moreOpen&&<div className="morePanel">'),"More filters panel opens on both tabs");
 assert.ok(home.includes('const placeMoreCount=setting!=="Any"?1:0;'),"Places badge counts Setting alone");
 assert.ok(home.includes('pq.set("setting",setting.toLowerCase())'),"places fetch sends the setting");
 assert.ok(home.includes('timeFilter,setting,coords'),"places fetch re-runs when the setting changes");
 assert.ok(home.includes('{resultTab==="events"&&<>'),"the three event-only toggles sit in an events-only fragment");
 assert.ok(home.includes('checked={dropIn}'),"Drop-in toggle is still there, event-only");
 assert.ok(home.includes('checked={seniors}'),"Seniors toggle is still there, event-only");
 assert.ok(home.includes("PLACE_CATEGORIES"),"place chips come from the place categories");
 assert.ok(home.includes("categoryLabel(c.key)"),"place chips use the category labels");
 assert.ok(home.includes("resultTab,placeCats,placePaid"),"tab and place filters are saved/restored");
 assert.ok(home.includes('setResultTab("events")'),"a fresh search resets to Events");
});

test("mode row is on the Places tab too: All places / Popular / Favorites",()=>{
 const home=readFileSync(new URL("../app/page.tsx",import.meta.url),"utf8");
 // The row is not wrapped in an events-only fragment any more — it renders on
 // both tabs, with only the first label switching.
 assert.ok(!home.includes('{resultTab==="events"&&<>\n    {/* Two ways to look'),"mode row is not events-only");
 assert.ok(home.includes('{t(resultTab==="places"?"All places":"All events")}'),"first label is All places on Places, All events on Events");
 assert.ok(home.includes('onClick={()=>resultTab==="places"?setPlaceMode("all"):switchMode("all")}'),"All places switches the places mode, not the events view");
 assert.ok(home.includes('onClick={()=>resultTab==="places"?setPlaceMode("big"):switchMode("big")}'),"Popular switches the places mode on the Places tab");
 assert.ok(home.includes('onClick={()=>resultTab==="places"?setPlaceMode("fav"):switchMode("fav")}'),"Favorites switches the places mode on the Places tab");
 assert.ok(home.includes('const[placeMode,setPlaceMode]=useState<"all"|"big"|"fav">("all")'),"places keep their own mode state");
 // Popular has no popularity data for places yet: same nearby places, proximity
 // order — so the list is unfiltered in both All and Popular; Favorites filters
 // to the saved place slugs.
 assert.ok(home.includes('const placesShown=placeMode==="fav"?places.filter(p=>savedIds.includes(p.slug)):places;'),"Favorites filters to saved slugs, All/Popular show the same list");
 assert.ok(home.includes('"No favorite places yet."'),"Favorites has its own empty state");
 assert.ok(home.includes("resultTab,placeCats,placePaid,placeMode"),"places mode is saved/restored with the view");
 // The events mode notes stay event-only: no popularity claim on the Places tab.
 assert.ok(home.includes('{resultTab==="events"&&view==="big"&&<p className="modeNote">'),"Popular note is event-only");
 assert.ok(home.includes('{resultTab==="events"&&view==="fav"&&<p className="modeNote">'),"Favorites note is event-only");
});

// ---- Places origin: the same origin as Events (Dec 24) ----
// With ZIP 33130 searched, Events measured from 33130 but Tinez read 39.0 mi
// on /places and its detail page — the distance from the IP/default Sunrise
// origin (40.6 mi), not from 33130 (~20 mi). Two causes: /api/places parsed
// missing lat/lng with Number(null), which is 0, so a ZIP-only fetch measured
// from (0,0) and the radius hid every place; and the browse and detail pages
// never received the chosen origin at all. All three now resolve through the
// one visitorFromOrigin, and the origin rides on the place links.
test("visitorFromOrigin: explicit lat/lng wins, missing coords are never (0,0)",async()=>{
 const noFetch=globalThis.fetch;
 globalThis.fetch=async()=>{throw new Error("fetch must not run when lat/lng are given");};
 try{
  assert.deepEqual(await visitorFromOrigin({lat:"25.7",lng:"-80.2",zip:"33130"},new Headers()),{lat:25.7,lng:-80.2});
 }finally{globalThis.fetch=noFetch;}
});
test("visitorFromOrigin: a searched ZIP resolves, (0,0) counts as absent",async()=>{
 const real=globalThis.fetch;
 globalThis.fetch=async()=>({status:200,ok:true,json:async()=>({places:[{latitude:"25.7672",longitude:"-80.2059","place name":"Miami","state abbreviation":"FL"}]})}) as any;
 try{
  assert.deepEqual(await visitorFromOrigin({zip:"33130"},new Headers()),{lat:25.7672,lng:-80.2059});
  // missing lat/lng (not 0) and an explicit (0,0) both fall through to the ZIP:
  assert.deepEqual(await visitorFromOrigin({lat:"0",lng:"0",zip:"33130"},new Headers()),{lat:25.7672,lng:-80.2059});
 }finally{globalThis.fetch=real;}
});
test("visitorFromOrigin: no origin at all falls back to the site default (Sunrise)",async()=>{
 assert.deepEqual(await visitorFromOrigin({},new Headers()),DEFAULT_VISITOR);
 assert.deepEqual(await visitorFromOrigin({lat:"",lng:"",zip:""},new Headers()),DEFAULT_VISITOR);
});
test("milesToPlace: from ZIP 33130 Tinez Farms is ~20 mi, not the 39.0 mi from Sunrise",()=>{
 const tinez={latitude:25.613937,longitude:-80.4766847};
 const mi33130=milesToPlace(tinez,{lat:25.7672,lng:-80.2059});
 assert.ok(mi33130!=null&&mi33130>18&&mi33130<22,`expected ~20 mi from 33130, got ${mi33130}`);
 const miSunrise=milesToPlace(tinez,DEFAULT_VISITOR);
 assert.ok(miSunrise!=null&&miSunrise>39&&miSunrise<42,`expected ~40.6 mi from Sunrise, got ${miSunrise}`);
});
test("originQuery: lat/lng first, else the ZIP, else empty",()=>{
 assert.equal(originQuery({lat:25.7,lng:-80.2,zip:"33130"}),"lat=25.7&lng=-80.2");
 assert.equal(originQuery({zip:"33130"}),"zip=33130");
 assert.equal(originQuery({lat:0,lng:0,zip:"33130"}),"zip=33130");
 assert.equal(originQuery({}),"");
 assert.equal(originQuery({lat:undefined,lng:undefined,zip:"3313"}),"");
});
test("home and browse carry the origin to the place page; the detail page reads it",()=>{
 const home=readFileSync(new URL("../app/page.tsx",import.meta.url),"utf8");
 assert.ok(home.includes("const placeOrigin=originQuery({lat:coords?.lat,lng:coords?.lng,zip:searchedZip})"),"home builds the origin from geolocation or the searched ZIP");
 assert.ok(home.includes("origin={placeOrigin||undefined}"),"home cards carry the origin");
 assert.ok(home.includes('`/places?${placeOrigin}`'),"See all places carries the origin");
 const card=readFileSync(new URL("../app/components/PlaceCard.tsx",import.meta.url),"utf8");
 assert.ok(card.includes("origin?:string"),"PlaceCard takes an origin");
 assert.ok(card.includes("`/places/${p.slug}?${origin}`"),"PlaceCard appends the origin to the detail link");
 const detail=readFileSync(new URL("../app/places/[slug]/page.tsx",import.meta.url),"utf8");
 assert.ok(detail.includes('zip?:string;lat?:string;lng?:string'),"detail page accepts the origin on the URL");
 assert.ok(detail.includes("visitorFromOrigin("),"detail page resolves the shared origin");
 assert.ok(!detail.includes("x-vercel-ip-latitude"),"detail page no longer reads the edge directly");
});

// ---- Address line: the town must appear once (Dec 24) ----
// The place page rendered "16405 SW 177th Ave, Miami, FL 33187, Miami, FL"
// because the seed stores the full address and the page joined address + town.
test("fullAddress: a full address keeps the town once, a street-only one gains it",()=>{
 assert.equal(fullAddress("16405 SW 177th Ave, Miami, FL 33187","Miami, FL"),"16405 SW 177th Ave, Miami, FL 33187");
 assert.equal(fullAddress("16405 SW 177th Ave","Miami, FL"),"16405 SW 177th Ave, Miami, FL");
 assert.equal(fullAddress("","Miami, FL"),"Miami, FL");
 assert.equal(fullAddress("16405 SW 177th Ave, Miami, FL 33187",""),"16405 SW 177th Ave, Miami, FL 33187");
 assert.equal(fullAddress(null,null),"");
 assert.equal(fullAddress("  1 Main St, Miami, FL  ","  Miami, FL  "),"1 Main St, Miami, FL");
});
test("detail page: the WHERE line uses fullAddress, not address + town",()=>{
 const detail=readFileSync(new URL("../app/places/[slug]/page.tsx",import.meta.url),"utf8");
 assert.ok(detail.includes("const where=fullAddress(a.address,a.town)"),"WHERE line is the deduped address");
 assert.ok(!detail.includes("[a.address,a.town].filter(Boolean).join"),"old address + town join is gone");
});

// ---- Separator spacing: "Miami, FL · 39.0 mi away" (Dec 24) ----
// The render showed "Miami, FL· 39.0 mi away", missing the space before the
// dot. Both places renderings now use the Events convention — a non-breaking
// space before the dot — so the spacing holds everywhere the separator shows.
test("places separator: non-breaking space before the dot, like the event cards",()=>{
 const card=readFileSync(new URL("../app/components/PlaceCard.tsx",import.meta.url),"utf8");
 const detail=readFileSync(new URL("../app/places/[slug]/page.tsx",import.meta.url),"utf8");
 assert.ok(card.includes("`\u00a0· ${distanceText(p.miles)} ${t(\"away\")}"),"card distance uses the non-breaking-space separator");
 assert.ok(!card.includes("` · ${distanceText(p.miles)}"),"card no longer uses a plain space before the dot");
 assert.ok(detail.includes("`\u00a0· ${dist} ${t(\"away\")}"),"detail distance uses the non-breaking-space separator");
 assert.ok(!detail.includes("` · ${dist}"),"detail no longer uses a plain space before the dot");
 const event=readFileSync(new URL("../app/components/EventCard.tsx",import.meta.url),"utf8");
 assert.ok(event.includes("u00a0· ${e.distanceMiles.toFixed(1)} mi"),"places now match the event-card separator (EventCard writes the nbsp as the \\u00a0 escape)");
});
