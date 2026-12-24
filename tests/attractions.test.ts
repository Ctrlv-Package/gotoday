import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {ATTRACTION_SEED,admissionLabel,isAttractionSlug,normVenueName,distanceText,milesToPlace,dateToYmd} from "../lib/attractions";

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
