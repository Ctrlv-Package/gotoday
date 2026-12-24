import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {ES,RU} from "../lib/i18n-dict";
import {ATTRACTION_SEED,admissionLabel,isAttractionSlug,normVenueName,distanceText,milesToPlace,dateToYmd,PLACE_CATEGORIES,categoryLabel,sortPlacesByDistance,visitorFromHeaders,DEFAULT_VISITOR} from "../lib/attractions";

// "Places to go" (Pedro, Dec 24, 2026): places get their own lane, never mixed into the
// dated event feed. 2A-1 is the first slice only — the attractions table, the place page,
// Tinez Farms seeded as the only entry, and its upcoming events wired by venue match.
// Every rule below is general: no fixture names a fix for one place.

// ---- Admission label (Pedro's decision 4, Dec 24) ----
// A verified price shows; a place known to charge with no verified price shows
// "Price not listed" — never a guessed number, never a default to Free.
test("admissionLabel: free, priced, and price-not-listed",()=>{
 assert.equal(admissionLabel({paid:false}),"Free");
 assert.equal(admissionLabel({paid:true,priceText:"$13 adult, $10 child (2–12)"}),"$13 adult, $10 child (2–12)");
 assert.equal(admissionLabel({paid:true,priceText:null}),"Price not listed");
 assert.equal(admissionLabel({paid:true,priceText:"  "}),"Price not listed");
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
test("milesToPlace: Sunrise to Tinez Farms is a real drive, nulls stay null",()=>{
 const tinez={latitude:25.613937,longitude:-80.4766847};
 const mi=milesToPlace(tinez,{lat:26.15,lng:-80.29});
 assert.ok(mi!=null&&mi>30&&mi<45,`expected 30-45 mi, got ${mi}`);
 assert.equal(milesToPlace(tinez,null),null);
 assert.equal(milesToPlace({latitude:null,longitude:null},{lat:26.15,lng:-80.29}),null);
});

// ---- The seed (2A-1 is one entry only) ----
test("ATTRACTION_SEED: Tinez Farms is the only entry, fully curated",()=>{
 assert.equal(ATTRACTION_SEED.length,1,"2A-1 seeds one place only");
 const t=ATTRACTION_SEED[0];
 assert.equal(t.slug,"tinez-farms");
 assert.equal(t.name,"Tinez Farms");
 assert.equal(t.town,"Miami, FL");
 assert.equal(t.category,"farm");
 assert.ok(/^16405 SW 177th Ave/.test(t.address));
 assert.equal(t.website,"https://www.tinezfarms.com/");
 // Hours from the farm's own admission page, crawled Dec 24, 2026: closed Mondays.
 // (Other guides list closed Tuesdays for the Christmas season; the farm's own site wins.)
 assert.ok(t.hours.includes("Monday"),`hours should name the closed day, got: ${t.hours}`);
 assert.equal(t.paid,true);
 assert.ok((t.priceText||"").includes("$"),"a paid place with a verified price shows it");
 assert.ok(t.description.length>40);
 assert.ok(t.goodToKnow&&t.goodToKnow.length>10);
 assert.ok((t.photoUrl||"").startsWith("https://"),"the place's own photo URL");
 assert.equal(t.venueMatch,normVenueName(t.name));
 assert.equal(t.lastChecked,"2026-12-24");
 assert.ok(t.latitude!=null&&t.latitude>25&&t.latitude<26,"latitude in Miami");
 assert.ok(t.longitude!=null&&t.longitude>-81&&t.longitude<-80,"longitude in Miami");
});

// ---- The table lives in schema.ts (not on venues) ----
test("schema.ts creates the attractions table; venues gains no attraction columns",()=>{
 const schema=readFileSync(new URL("../lib/schema.ts",import.meta.url),"utf8");
 assert.ok(schema.includes("create table if not exists attractions("),"attractions table DDL present");
 assert.ok(!/alter table venues add column if not exists (hours|price_text|category|last_checked)/.test(schema),"no attraction columns on venues");
});

// ---- The page route wires the loader and the admission label ----
test("app/places/[slug]/page.tsx loads the attraction and shows admission + upcoming events",()=>{
 const page=readFileSync(new URL("../app/places/[slug]/page.tsx",import.meta.url),"utf8");
 assert.ok(page.includes("loadAttraction("),"page loads the attraction");
 assert.ok(page.includes("admissionLabel("),"page shows the admission label");
 assert.ok(page.includes("Upcoming events here"),"page lists upcoming events here");
 assert.ok(!page.includes("loadEvent("),"place page never loads an event as the subject");
});

// ---- Browse (2B): categories, proximity order, visitor location ----
// The browse is one scroll ordered by proximity (Pedro Dec 24: "same like events
// but by proximity"), with category chips as filters, not tabs.
test("PLACE_CATEGORIES: the five plan categories, and categoryLabel names them",()=>{
 assert.deepEqual(PLACE_CATEGORIES.map(c=>c.key),["farm","garden","museum","zoo","water"]);
 assert.equal(categoryLabel("farm"),"Farms");
 assert.equal(categoryLabel("garden"),"Gardens");
 assert.equal(categoryLabel("museum"),"Museums");
 assert.equal(categoryLabel("zoo"),"Zoos");
 assert.equal(categoryLabel("water"),"Water");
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
 assert.ok(page.includes("visitorFromHeaders("),"browse reads the edge location");
 assert.ok(page.includes("DEFAULT_VISITOR"),"browse falls back to the default location");
 assert.ok(page.includes("PLACE_CATEGORIES"),"browse renders the category chips");
 assert.ok(page.includes("PlaceCard"),"browse renders place cards");
 assert.ok(!page.includes("loadEvent("),"browse never loads events");
});

test("search API: places match by name, with distance when the visitor is known",()=>{
 const route=readFileSync(new URL("../app/api/places/route.ts",import.meta.url),"utf8");
 assert.ok(route.includes("searchAttractions("),"route searches places by name");
 assert.ok(route.includes("milesToPlace("),"route adds distance when lat/lng are given");
});

test("places API: no query returns the nearest places, capped; search is proximity-ordered",()=>{
 const route=readFileSync(new URL("../app/api/places/route.ts",import.meta.url),"utf8");
 assert.ok(route.includes("listAttractions("),"no-query branch lists the attractions");
 assert.ok(route.includes("sortPlacesByDistance("),"both branches order nearest first");
 assert.ok(route.includes("slice(0,4)"),"nearest list is capped for the home section");
 assert.ok(route.includes("zipCoords("),"a searched ZIP resolves the same way events resolve it");
 assert.ok(route.includes("visitorFromHeaders("),"edge location when no coords or ZIP");
 assert.ok(route.includes("DEFAULT_VISITOR"),"default location fallback");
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

test("home: 'Places to go' section below the hero, above the feed",()=>{
 const home=readFileSync(new URL("../app/page.tsx",import.meta.url),"utf8");
 assert.ok(home.includes("placesHome"),"home renders a Places to go section");
 assert.ok(home.includes("nearPlaces"),"home fetches the nearest places");
 assert.ok(home.includes("See all places"),"section links to the full browse");
 // Below the hero, above the dated feed: the section marker comes after the hero
 // closes and before the results section opens.
 const heroEnd=home.indexOf("</section>",home.indexOf('className="hero"'));
 assert.ok(heroEnd>0&&home.indexOf("placesHome")>heroEnd,"section is below the hero");
 assert.ok(home.indexOf("placesHome")<home.indexOf('id="results"'),"section is above the results");
 // Hidden while a search is active: then Places lives in the tab switch.
 assert.ok(home.includes("!query.trim()&&nearPlaces.length>0"),"section hides during search");
});

test("new strings are translated (Events, See all places, No places match)",()=>{
 for(const s of ["Events","See all places","No places match that search."]){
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

test("nav + back: Places in the main navigation, place page goes back to Places",()=>{
 const header=readFileSync(new URL("../app/components/SiteHeader.tsx",import.meta.url),"utf8");
 assert.ok(header.includes('href="/places"'),"SiteHeader links to Places");
 const home=readFileSync(new URL("../app/page.tsx",import.meta.url),"utf8");
 assert.ok(home.includes('href="/places"'),"home hero links to Places");
 const page=readFileSync(new URL("../app/places/[slug]/page.tsx",import.meta.url),"utf8");
 assert.ok(page.includes('href="/places"'),"place page goes back to Places");
 assert.ok(page.includes("Back to places"),"place page back button says so");
});
