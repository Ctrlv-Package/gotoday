// Local attractions ("Places to go"): hand-curated places, never mixed into the dated
// event feed. One canonical row per place (name+town), seeded from a code list below —
// NOT columns on the venues table: venue rows are created per name+address by ingestion
// (one place can hold several rows), so a column would need backfilling and deduping per
// row; a curated list keyed on the place SLUG is the precise mechanism (the same reason
// lib/venueAdmission.ts gives for its name-keyed seed list). The seed is the source of
// truth for what exists; the table is where the page reads it from (and where the 2C
// freshness loop will re-verify it). A seed row is inserted only when its slug is missing,
// so a curated edit in the database is never overwritten by the code.
//
// Phase 0 (Dec 27, 2026): a place stores one summary line (hours + "from $X", verified
// against the place's own site) and the official hours link — the copied hours and price
// fields are gone, so nothing goes stale in the database. A place publishes only with a
// real photo stored and verified by provenance (status "published" + a stored image);
// photo-less places are drafts, and a seasonal display hides after its until date and
// returns automatically when the pipeline re-verifies it next season. No per-place
// human confirmation anywhere: the pipeline consumes, verifies and publishes.
import {db} from "./db";
import {ensureSchema,ensureSchemaSoft} from "./schema";
import {storeAdminPhotoFromUrl} from "./images";
import * as imagesLib from "./images";
import {dateToYmd,isAttractionSlug,visitorFromHeaders,DEFAULT_VISITOR} from "./attractionsPure";
import {zipCoords} from "./zipLookup";

export type AttractionSeed={
 slug:string;name:string;town:string;category:string;address:string;
 latitude:number|null;longitude:number|null;website:string;summaryLine:string;hoursUrl:string;
 setting:"indoor"|"outdoor"|"both"|null;
 paid:boolean;description:string;goodToKnow:string|null;
 photoUrl:string|null;photoCredit:string|null;photoSource:"own-site"|"commons"|"guide"|"video"|null;
 status:"draft"|"published";untilDate:string|null;venueMatch:string;lastChecked:string;
};

export type Attraction={
 id:number;slug:string;name:string;town:string;category:string;address:string|null;
 latitude:number|null;longitude:number|null;website:string|null;summaryLine:string|null;hoursUrl:string|null;
 setting:string|null;
 paid:boolean;freeAssumed?:boolean;description:string;goodToKnow:string|null;
 imageUrl:string|null;photoUrl:string|null;photoCredit:string|null;photoSource:string|null;
 status:string;untilDate:string|null;photoStatus:string|null;venueMatch:string|null;lastChecked:string|null;
};

export type AttractionEvent={id:number;title:string;start:Date;timezone:string|null};

// Pure helpers live in ./attractionsPure (no database, no server-only imports)
// so the PlaceCard client component can use them too — re-exported here so
// server code and tests keep importing from this module.
export {isAttractionSlug,normVenueName,admissionLabel,distanceText,fullAddress,placeShareText,placeSharePath,dateToYmd,
 PLACE_CATEGORIES,categoryLabel,visitorFromHeaders,DEFAULT_VISITOR,milesToPlace,nearestTown,
 DEFAULT_PLACE_RADIUS_MI,
 sortPlacesByDistance,parseHours,isOpenOn,isOpenDuring,TIME_BUCKETS,rangeDays,
 placeMatchesFilters,originQuery} from "./attractionsPure";

/** The visitor origin for places, resolved the same way the Events list resolves
 *  its origin: precise lat/lng when the page has them (geolocation), else the
 *  searched ZIP resolved the same way /api/events resolves it, else the edge's
 *  approximate location, else the site's default (Sunrise). The /places browse
 *  and the place page used to read only the edge/default, so a ZIP searched on
 *  the home page was ignored there — Tinez read 39.0 mi from the IP location
 *  while Events read ~20 mi from 33130. And /api/places parsed missing lat/lng
 *  with Number(null) — which is 0 — so a ZIP-only fetch measured from (0,0),
 *  5,626 mi away, and the radius filtered every place out. Missing coordinates
 *  are NaN here (the /api/events `num` guard), never 0, and (0,0) counts as
 *  absent, so the ZIP fallback actually runs. */
export async function visitorFromOrigin(o:{lat?:string|null;lng?:string|null;zip?:string|null},h:Headers):Promise<{lat:number;lng:number}>{
 const num=(v:string|null|undefined)=>v==null||String(v).trim()===""?NaN:Number(v);
 const la=num(o.lat),lo=num(o.lng);
 if(Number.isFinite(la)&&Number.isFinite(lo)&&!(la===0&&lo===0))return{lat:la,lng:lo};
 const zip=(o.zip||"").trim();
 if(/^\d{5}$/.test(zip)){const z=await zipCoords(zip).catch(()=>null);if(z&&z.ok)return{lat:z.coords[0],lng:z.coords[1]};}
 return visitorFromHeaders(h)??DEFAULT_VISITOR;
}

// ---- The seed list ----
// Every entry lands here only with hours and prices verified from the place's own
// website or its own ticketing, checked the day it was added (see `lastChecked`).
// The summary line carries the hours and the verified "from $X" adult admission;
// NEVER invent a price: a place known to charge whose price could NOT be verified
// seeds with a summary line carrying no price (admissionLabel reads "Price not
// listed"), and a place whose charging is itself unknown is not seeded at all
// until verified. The full price list lives on the official page the summary
// line links to (hoursUrl), never copied into the database.
// The Christmas homes (Dec 24, 2026) are the documented exception: residential
// displays have no own website and no ticketing — they are free to view from the
// street, documented by the miamionthecheap Broward lights guide (updated Dec 23,
// 2026). Their addresses are verified (geocoded); their hours are the guide's
// words or "not published", never invented — Graziani's 6–10 PM window is the
// guide-reported typical hours, flagged UNVERIFIED for 2026 in goodToKnow.
// A home with no usable real photo seeds with photoUrl:null and status "draft"
// (never a stock or unrelated substitute); the photo gate keeps it out of browse
// until a real photo is stored, and seedAttractions backfills it when one is added.
export const ATTRACTION_SEED:AttractionSeed[]=[
 {
  slug:"tinez-farms",
  name:"Tinez Farms",
  town:"Miami, FL",
  category:"farm",
  address:"16405 SW 177th Ave, Miami, FL 33187",
  latitude:25.613937,
  longitude:-80.4766847,
  website:"https://www.tinezfarms.com/",
  // The farm's own admission page, crawled Dec 24, 2026: open Tue–Sun 10am–5pm, closed
  // Monday. Other guides list closed Tuesdays with Fri–Sun to 7pm during the Christmas
  // season — the farm's own site wins, and the good-to-know line carries the seasonal
  // extension, so a longer seasonal evening never reads as a wrong closing time.
  // Summary line: the hours above plus the verified "from" adult admission — the
  // weekday $13; the weekend $17 and the child prices live on the farm's site.
  summaryLine:"Tue–Sun 10 AM–5 PM · from $13",
  hoursUrl:"https://www.tinezfarms.com/",
  // Setting (Dec 24): "outdoor" — the farm's own site presents the visit as open-air
  // ("fun in the great outdoors", "charming outdoor setting", open-air pole barns;
  // barnyard, zip lines, maze and rides are all outside). The indoor market stand
  // is a shop within the visit, not a co-equal indoor attraction, so "both" would
  // mislead an Indoor filter into treating the farm as a rainy-day option.
  setting:"outdoor",
  paid:true,
  // The farm's own SimpleTix ticketing for the current season (Christmas at the Farm,
  // Dec 2, 2026–Jan 4, 2027): $13 adult / $10 child (2–12) weekdays, $17 / $15 weekends,
  // corroborated by ThingsMIA, FundayFinder and Miami Moms the same week. Seasonal
  // prices: the spring season may differ, which is what lastChecked is for.
  description:"A small, family-owned farm in Miami's Redland farming district, growing fresh, naturally grown produce and hosting seasonal family events. Meet the animals in the barnyard, ride the tubing slide and zipline, and pick up farm-fresh food — with scenic photo spots throughout the farm.",
  goodToKnow:"Hours and admission change with the season — check the farm's site before you go. Open later during seasonal events: Christmas at the Farm runs to 7 PM on Fri–Sun.",
  // The farm's own current-season ticketing art (Santa & the Grinch at the farm).
  // Seasonal image: refresh it at the next check when the season changes.
  photoUrl:"https://cdn.simpletix.com/b046a1b0-69ec-48a1-aa98-7df07177106c/shows/FaceBook_IMG1129.jpg",
  photoCredit:"Tinez Farms",
  photoSource:"own-site",
  status:"published",
  untilDate:null,
  venueMatch:"tinez farms",
  lastChecked:"2026-12-24",
 },
 {
  slug:"flamingo-gardens",
  name:"Flamingo Gardens",
  town:"Davie, FL",
  category:"garden",
  address:"3750 S Flamingo Rd, Davie, FL 33330",
  latitude:26.07384,
  longitude:-80.31338,
  website:"https://flamingogardens.org/",
  // The garden's own visit page, crawled Dec 24, 2026: daily 9:30 AM–5 PM,
  // last entry and last tram 4 PM, aviary closes 4:30 PM; closed Thanksgiving
  // and Christmas Day.
  summaryLine:"Daily 9:30 AM–5 PM · from $24",
  hoursUrl:"https://flamingogardens.org/",
  // Setting (Dec 24): "outdoor" — a 60-acre garden and wildlife sanctuary; the
  // Wray Home Museum is a small indoor stop within an open-air visit (the same
  // call as Tinez: the indoor shop is not a co-equal indoor attraction).
  setting:"outdoor",
  paid:true,
  // The garden's own visit page, Dec 24, 2026: $24 (12+), $17 (3–11), free age
  // 2 and under and for members.
  description:"Sixty acres of botanical gardens and a wildlife sanctuary in Davie, home to flamingos, native Florida wildlife and the historic Wray Home, with a butterfly garden and tram tours through the grounds.",
  goodToKnow:"Parking free. Last entry and last tram at 4 PM; the aviary closes at 4:30 PM. Closed Thanksgiving and Christmas Day.",
  // The garden's own visit-page hero image: flamingos at the sanctuary.
  photoUrl:"https://flamingogardens.org/wp-content/uploads/2021/07/splashe-2.jpg",
  photoCredit:"Flamingo Gardens",
  photoSource:"own-site",
  status:"published",
  untilDate:null,
  venueMatch:"flamingo gardens",
  lastChecked:"2026-12-24",
 },
 {
  slug:"museum-of-discovery-and-science",
  name:"Museum of Discovery and Science",
  town:"Fort Lauderdale, FL",
  category:"museum",
  address:"401 SW Second St, Fort Lauderdale, FL 33312",
  latitude:26.12099,
  longitude:-80.14797,
  website:"https://mods.org/",
  // The museum's own tickets and visitor pages, crawled Dec 24, 2026: Mon–Sat
  // 10 AM–5 PM, Sun 12–5 PM; closed Thanksgiving and during the October
  // Wine/Spirits/Culinary Celebration (the October closure lives in goodToKnow).
  summaryLine:"Mon–Sat 10 AM–5 PM; Sun 12 PM–5 PM · from $29.50",
  hoursUrl:"https://mods.org/",
  // Setting (Dec 24): "indoor" — five floors of indoor exhibits, planetarium
  // and IMAX; the museum's own site presents the visit as inside the building.
  setting:"indoor",
  paid:true,
  // The museum's own tickets page, Dec 24, 2026: non-member online $29.50
  // adult / $24 child (1–12), walk-up $31.50 / $26; Broward, Miami-Dade and
  // Palm Beach County residents $26.50 / $20 online with photo ID; free under 1.
  description:"Downtown Fort Lauderdale's hands-on science museum, with interactive exhibits across five floors, a planetarium, live science demonstrations and an IMAX theater.",
  goodToKnow:"Non-member admission includes the exhibits, the HoloTheater and one IMAX documentary. Closed Thanksgiving and during the October Wine/Spirits/Culinary Celebration; check the museum's calendar for special hours.",
  // The museum's own site carries no usable photo (Dec 24, 2026): the tickets
  // and visitor pages have only a sponsor logo and an ad banner — so the photo
  // is the museum exterior from Wikimedia Commons: File:Museum of Discovery
  // and Science (Fort Lauderdale, Florida).jpg, Tamanoeconomico, CC BY-SA 4.0,
  // Nov 6, 2018 — the white building with its yellow entrance canopy, seen
  // across the lawn. A real photo of the place itself, never a stock substitute.
  photoUrl:"https://thumb.wikimedia.org/wikipedia/commons/thumb/6/60/Museum_of_Discovery_and_Science_%28Fort_Lauderdale%2C_Florida%29.jpg/960px-Museum_of_Discovery_and_Science_%28Fort_Lauderdale%2C_Florida%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=index&utm_content=thumbnail&_=20181118184755",
  photoCredit:"Tamanoeconomico, CC BY-SA 4.0, via Wikimedia Commons",
  photoSource:"commons",
  status:"published",
  untilDate:null,
  venueMatch:"museum of discovery and science",
  lastChecked:"2026-12-24",
 },
 {
  slug:"zoo-miami",
  name:"Zoo Miami",
  town:"Miami, FL",
  category:"zoo",
  address:"12400 SW 152 St, Miami, FL 33177",
  latitude:25.62665,
  longitude:-80.39357,
  website:"https://www.zoomiami.org/",
  // The zoo's own FAQ and tickets pages, Dec 24, 2026: daily 10 AM–5 PM,
  // last ticket 4 PM; on days with a special evening event the zoo closes at
  // 4 PM (last ticket 3 PM); Christmas Day noon–5 PM, Thanksgiving 10 AM–3 PM.
  summaryLine:"Daily 10 AM–5 PM · from $30",
  hoursUrl:"https://www.zoomiami.org/",
  // Setting (Dec 24): "outdoor" — 750 acres of open-air exhibits; the
  // air-conditioned indoor stops (reptile house, gift shops) are minor parts
  // of an open-air visit.
  setting:"outdoor",
  paid:true,
  // The zoo's own online shop and Dec 2026 reads of zoomiami.org: $30 (13+),
  // $26 (3–12), tax included, free under 3. The tickets page as crawled is
  // stale (Mar 2025, $25.95 / $21.95) and does NOT reflect current pricing —
  // re-check it at the next freshness pass.
  description:"Florida's largest zoo, on 750 acres of open-air exhibits with animals from Asia, Africa, Australia and the Americas, plus a monorail and a wildlife amphitheater.",
  goodToKnow:"Parking free. On days with a special evening event the zoo closes at 4 PM (last ticket 3 PM). Christmas Day 12 PM–5 PM; Thanksgiving 10 AM–3 PM.",
  // The zoo's own site carries no usable photo (Dec 24, 2026): no images
  // surfaced on the zoo's own pages — so the photo is the Samburu Giraffe
  // Feeding Station from Wikimedia Commons: File:Samburu Giraffe Feeding
  // Station at Zoo Miami.jpg, Jedi94, CC BY-SA, Mar 30, 2016 — giraffes at
  // the zoo's feeding station, used on Wikipedia's Zoo Miami article. A real
  // photo of the place itself, never a stock substitute.
  photoUrl:"https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d8/Samburu_Giraffe_Feeding_Station_at_Zoo_Miami.jpg/960px-Samburu_Giraffe_Feeding_Station_at_Zoo_Miami.jpg?utm_source=commons.wikimedia.org&utm_campaign=index&utm_content=thumbnail&_=20160623090923",
  photoCredit:"Jedi94, CC BY-SA, via Wikimedia Commons",
  photoSource:"commons",
  status:"published",
  untilDate:null,
  venueMatch:"zoo miami",
  lastChecked:"2026-12-24",
 },
 {
  slug:"butterfly-world",
  name:"Butterfly World",
  town:"Coconut Creek, FL",
  category:"garden",
  address:"3600 W Sample Rd, Coconut Creek, FL 33073",
  latitude:26.27385,
  longitude:-80.17262,
  website:"https://butterflyworld.com/",
  // The park's own homepage, crawled Dec 24, 2026: Mon–Sat 9 AM–5 PM,
  // Sun 11 AM–5 PM, last entry 4 PM, last lorikeet feeding 4:15 PM, aviaries
  // close 4:30 PM. The holiday closures (Easter Sunday, Thanksgiving,
  // Christmas Day) live in goodToKnow, NOT here: the hours parser reads a
  // "closed <weekday>" clause as a weekly closure, and "closed Easter Sunday"
  // would wrongly close every Sunday.
  summaryLine:"Mon–Sat 9 AM–5 PM; Sun 11 AM–5 PM · from $32.50",
  hoursUrl:"https://butterflyworld.com/",
  // Setting (Dec 24): "outdoor" — the park's own words are three massive
  // "open-air" aviaries plus outdoor gardens; the indoor museum and bug zoo
  // are minor stops within an open-air visit.
  setting:"outdoor",
  paid:true,
  // The park's own contact page, Dec 24, 2026: $32.50 adults and seniors,
  // $22.50 children (3–11), free age 2 and under; no reservations.
  description:"Three massive open-air aviaries with thousands of free-flying butterflies, exotic birds and tropical plants, plus a bug zoo, a museum and gardens inside Tradewinds Park.",
  goodToKnow:"Last entry 4 PM; aviaries close 4:30 PM; last lorikeet feeding 4:15 PM ($2 per cup of nectar, cash only). Closed Easter Sunday, Thanksgiving and Christmas Day. Tradewinds Park charges a $3 per vehicle gate fee on weekends and holidays.",
  // The park's own marketing photo used to live on shebuystravel.com and 403s
  // (Dec 27, 2026) — replaced with a Wikimedia Commons photo taken AT the park:
  // File:Morpho didius 1zz.jpg, David J. Stang, Feb 13, 2007 — a Morpho didius
  // photographed at Butterfly World, Coconut Creek, per the file's own
  // description. A real photo of the place itself, never a stock substitute.
  photoUrl:"https://thumb.wikimedia.org/wikipedia/commons/thumb/4/4b/Morpho_didius_1zz.jpg/960px-Morpho_didius_1zz.jpg?utm_source=commons.wikimedia.org&utm_campaign=index&utm_content=thumbnail&_=20171005012224",
  photoCredit:"David J. Stang, via Wikimedia Commons",
  photoSource:"commons",
  status:"published",
  untilDate:null,
  venueMatch:"butterfly world",
  lastChecked:"2026-12-24",
 },
 // ---- Christmas homes (Dec 24, 2026) ----
 // Residential displays the site was missing entirely (the Graziani / Davie
 // coverage gap): Pedro asked for them live tonight, Christmas Eve. Category is
 // "display" (Phase 0, Dec 27, 2026 — they moved out of "garden" into their own
 // seasonal display lane); these are outdoor yard displays, viewed from the
 // street. Website for all five is the guide that documents them — the homes
 // have no own website. untilDate 2027-01-01: the season ends after December,
 // the homes hide, and they return automatically next season when the pipeline
 // re-verifies the display is still listed — no manual re-confirmation.
 {
  slug:"graziani-family-christmas-lights",
  name:"Graziani Family Christmas Lights",
  town:"Pembroke Pines, FL",
  category:"display",
  address:"2100 NW 112th Terrace, Pembroke Pines, FL 33026",
  latitude:26.0270584,
  longitude:-80.2985161,
  website:"https://miamionthecheap.com/holiday-christmas-lights-broward/",
  // Hours UNVERIFIED for 2026: the guide's own page still says "no word yet on
  // 2026 plans" (stale), but Google Maps and December 2026 Instagram reels
  // (@thebrowardscene Dec 8, @thesoflamom Dec 9/21, @kidsactivitiesfl Dec 17,
  // @ohsoflorida Dec 12, @pembrokepines_mommyclub Dec 6, @thegslifestyle Dec 23)
  // confirm the display is running. 6–10 PM is the guide-reported TYPICAL
  // window through December, not a verified 2026 schedule — goodToKnow says so.
  summaryLine:"Typically 6–10 PM through December",
  hoursUrl:"https://miamionthecheap.com/holiday-christmas-lights-broward/",
  setting:"outdoor",
  paid:false,
  description:"A free residential Christmas lights display — a decorated home the neighborhood lines up to see, free to view from the street.",
  goodToKnow:"Hours are guide-reported typical hours (6–10 PM through December), NOT verified for 2026 — the guide's own page still says 'no word yet on 2026 plans'. The display is confirmed running for 2026 by Google Maps and December Instagram reels. View from the street; do not block driveways or the neighbors' homes.",
  // Photo: frame from a Dec 2026 YouTube Shorts walkthrough of the display
  // ("LUCES NAVIDEÑAS GRATIS POR LA FAMILIA GRAZIANI", Diana Milla /
  // Doblemente mamá) — Donald Duck figure in front of the lit reindeer and
  // tree. 480x360, small channel watermark top-center; the seed stores it as
  // a protected admin photo. i.ytimg.com is a stable host.
  photoUrl:"https://i.ytimg.com/vi/HYnTOk1ktNs/hq2.jpg",
  photoCredit:"Diana Milla / Doblemente mamá",
  photoSource:"video",
  status:"published",
  untilDate:"2027-01-01",
  venueMatch:"graziani family christmas lights",
  lastChecked:"2026-12-24",
 },
 {
  slug:"barbusca-house",
  name:"Barbusca House",
  town:"Oakland Park, FL",
  category:"display",
  address:"100 NE 57th Street, Oakland Park, FL 33334",
  latitude:26.1974113,
  longitude:-80.1458478,
  website:"https://miamionthecheap.com/holiday-christmas-lights-broward/",
  // The guide (updated Dec 23, 2026): lights 6–10 PM Sun–Thu, until 11 PM
  // Fri–Sat; animatronics run on weekends.
  summaryLine:"Sun–Thu 6–10 PM; Fri–Sat 6–11 PM",
  hoursUrl:"https://miamionthecheap.com/holiday-christmas-lights-broward/",
  setting:"outdoor",
  paid:false,
  description:"A decorated home with a big Christmas lights display — animated figures and lights across the yard, free to view from the street.",
  goodToKnow:"Lights 6–10 PM Sun–Thu, until 11 PM Fri–Sat; animatronics run on weekends. View from the street; do not block driveways.",
  // The guide's own photo of the actual house (Candace West Photography).
  photoUrl:"https://miamionthecheap.com/lotc-cms/wp-content/uploads/2025/12/barbusca-house-oakland-park-2025-candace-west-photography-728x580.jpeg",
  photoCredit:"Candace West Photography",
  photoSource:"guide",
  status:"published",
  untilDate:"2027-01-01",
  venueMatch:"barbusca house",
  lastChecked:"2026-12-24",
 },
 {
  slug:"fuccile-family-christmas-lights",
  name:"Fuccile Family Christmas Lights",
  town:"Dania Beach, FL",
  category:"display",
  address:"306 SE 6th St, Dania Beach, FL 33004",
  latitude:26.0419594,
  longitude:-80.1390146,
  website:"https://miamionthecheap.com/holiday-christmas-lights-broward/",
  // The guide (updated Dec 23, 2026): lights on since Nov 26, 2026; no hours
  // stated. The family promotes the display on Instagram
  // (@fuccilechristmaslights) — that is where nightly times would be found.
  summaryLine:"Hours not published — check the family's Instagram for nightly times",
  hoursUrl:"https://miamionthecheap.com/holiday-christmas-lights-broward/",
  setting:"outdoor",
  paid:false,
  description:"A family-run Christmas lights display, free to view from the street.",
  goodToKnow:"Lights on since Nov 26, 2026. Hours not published — check the family's Instagram (@fuccilechristmaslights) for nightly times. View from the street.",
  // No usable real photo (checked Dec 27, 2026): the guide carries none, there
  // is no Commons photo of a family's house, the Instagram reels are CDN links
  // that expire, the Island Girl Guide lists it text-only, and the Local 10
  // video's thumbnail could not be verified to show the display. photoUrl:null
  // and status "draft": the photo gate keeps it out of browse until a real
  // photo is stored — never a stock or unrelated substitute.
  photoUrl:null,
  photoCredit:null,
  photoSource:null,
  status:"draft",
  untilDate:"2027-01-01",
  venueMatch:"fuccile family christmas lights",
  lastChecked:"2026-12-24",
 },
 {
  slug:"macek-family-christmas-lights",
  name:"Macek Family Christmas Lights",
  town:"Pompano Beach, FL",
  category:"display",
  address:"2700 SE 6th Street, Pompano Beach, FL 33062",
  latitude:26.2258064,
  longitude:-80.0970080,
  website:"https://miamionthecheap.com/holiday-christmas-lights-broward/",
  // The guide (updated Dec 23, 2026) and Noelly: expected to open Thanksgiving
  // night; runs nightly through Christmas. No hours stated.
  summaryLine:"Nightly through Christmas (hours not published)",
  hoursUrl:"https://miamionthecheap.com/holiday-christmas-lights-broward/",
  setting:"outdoor",
  paid:false,
  description:"A family Christmas lights display, free to view from the street.",
  goodToKnow:"Expected to open Thanksgiving night; runs nightly through Christmas. Hours not published. View from the street.",
  // The guide's own photo of the actual house (Candace West Photography).
  photoUrl:"https://miamionthecheap.com/lotc-cms/wp-content/uploads/2025/12/macek-family-2025-candace-west-photography-2-728x546.jpeg",
  photoCredit:"Candace West Photography",
  photoSource:"guide",
  status:"published",
  untilDate:"2027-01-01",
  venueMatch:"macek family christmas lights",
  lastChecked:"2026-12-24",
 },
 {
  slug:"holiday-house-ne-38th-street",
  name:"Holiday House NE 38th St",
  town:"Oakland Park, FL",
  category:"display",
  address:"798 NE 38th St, Oakland Park, FL 33334",
  latitude:26.1739110,
  longitude:-80.1366690,
  website:"https://miamionthecheap.com/holiday-christmas-lights-broward/",
  // The guide (updated Dec 23, 2026): no hours stated; a Facebook link only.
  summaryLine:"Hours not published",
  hoursUrl:"https://miamionthecheap.com/holiday-christmas-lights-broward/",
  setting:"outdoor",
  paid:false,
  description:"A decorated home with a Christmas lights display, free to view from the street.",
  goodToKnow:"Hours not published. View from the street; do not block driveways.",
  // The guide's own photo of the actual house (Candace West Photography).
  photoUrl:"https://miamionthecheap.com/lotc-cms/wp-content/uploads/2025/12/holiday-house-oakland-park-2025-candace-west-photography-2-728x403.jpeg",
  photoCredit:"Candace West Photography",
  photoSource:"guide",
  status:"published",
  untilDate:"2027-01-01",
  venueMatch:"holiday house ne 38th st",
  lastChecked:"2026-12-24",
 },
];

/** Insert the seed rows that are missing (never overwrites a row already there).
 *  Stores each new row's own photo as an admin photo (protected from the image purge),
 *  so the place page never renders photo-less. A photo failure never fails the seed —
 *  the row keeps photo_status "failed: <reason>" until a real photo stores. Backfills
 *  the Phase 0 fields where they are still null, so a curated edit in the database is
 *  never overwritten. */
export async function seedAttractions():Promise<void>{
 await ensureSchema();
 const existing=new Set((await db.query("select slug from attractions").catch(()=>({rows:[]}))).rows.map((r:any)=>String(r.slug)));
 for(const s of ATTRACTION_SEED){
  // Backfill the photo for rows seeded while the seed had none (MODS and Zoo
  // Miami were seeded photo-less) — only where photo_url is still null, so a
  // curated photo in the database is never overwritten. The stored copy is
  // filled in below, so the browse gate (a stored image) passes on the next read.
  if(s.photoUrl)await db.query("update attractions set photo_url=$1,updated_at=now() where slug=$2 and photo_url is null",[s.photoUrl,s.slug]).catch(()=>{});
  if(existing.has(s.slug)){
   // Backfill the Phase 0 fields on rows seeded before they existed — COALESCE
   // fills only the nulls, so a curated edit is never overwritten.
   await db.query(`update attractions set summary_line=coalesce(summary_line,$1),hours_url=coalesce(hours_url,$2),
    photo_credit=coalesce(photo_credit,$3),photo_source=coalesce(photo_source,$4),until_date=coalesce(until_date,$5),updated_at=now()
    where slug=$6 and (summary_line is null or hours_url is null or photo_credit is null or photo_source is null or until_date is null)`,
    [s.summaryLine,s.hoursUrl,s.photoCredit,s.photoSource,s.untilDate,s.slug]).catch(()=>{});
   // A seed-draft row with no stored photo is a draft (Fuccile): the old rows
   // all took status "published" from the column default, which would claim a
   // photo-less place is published while the gate hides it.
   if(s.status==="draft")await db.query("update attractions set status='draft',updated_at=now() where slug=$1 and image_url is null",[s.slug]).catch(()=>{});
   // Store the seed photo for rows whose copy never stored (the old 403
   // Butterfly World URL): only where image_url is still null.
   if(s.photoUrl){
    const row=await db.query("select id from attractions where slug=$1 and image_url is null",[s.slug]).catch(()=>({rows:[]}));
    if(row.rows[0]?.id)await storeSeedPhoto(s.photoUrl,Number(row.rows[0].id));
   }
   continue;
  }
  const ins=await db.query(`insert into attractions(slug,name,town,category,address,latitude,longitude,website,summary_line,hours_url,setting,paid,description,good_to_know,photo_url,photo_credit,photo_source,status,until_date,venue_match,last_checked)
   values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) on conflict(slug) do nothing returning id`,
   [s.slug,s.name,s.town,s.category,s.address,s.latitude,s.longitude,s.website,s.summaryLine,s.hoursUrl,s.setting,s.paid,s.description,s.goodToKnow,s.photoUrl,s.photoCredit,s.photoSource,s.status,s.untilDate,s.venueMatch,s.lastChecked]).catch(()=>({rows:[]}));
  const id=ins.rows[0]?.id;
  // Backfill the setting for rows seeded before the column existed — only where
  // it is still null, so a curated edit in the database is never overwritten.
  await db.query("update attractions set setting=$1,updated_at=now() where slug=$2 and setting is null",[s.setting,s.slug]).catch(()=>{});
  if(id!=null&&s.photoUrl)await storeSeedPhoto(s.photoUrl,id);
  existing.add(s.slug);
 }
}

/** Store one seed photo and record the outcome on the row: "stored" on success,
 *  "failed: <reason>" when the fetch or the image check fails — the reason the
 *  admin page shows, instead of a silent gap. A failure never throws. */
async function storeSeedPhoto(photoUrl:string,id:number):Promise<void>{
 try{
  const stored=await storeAdminPhotoFromUrl(photoUrl);
  if(stored)await db.query("update attractions set image_url=$1,photo_status='stored',updated_at=now() where id=$2",[stored,id]);
  else await db.query("update attractions set photo_status=$1,updated_at=now() where id=$2",[`failed: ${imagesLib.lastAdminPhotoError||"could not store that photo"}`,id]);
 }catch{}
}

/** The browse gate (Phase 0): a place reaches visitors only when it is published,
 *  has a stored photo, and its season has not ended. Drafts and photo-less rows
 *  never render; a blocked source flags the place for checking, never drops it —
 *  there is no age-based drop. */
const PUBLISHED_SQL=`status='published' and image_url is not null and (until_date is null or until_date>=current_date)`;
const ATTRACTION_COLS=`id,slug,name,town,category,address,latitude,longitude,website,summary_line,hours_url,setting,paid,free_assumed,description,good_to_know,image_url,photo_url,photo_credit,photo_source,status,until_date,photo_status,venue_match,last_checked`;

/** One row from the attractions table -> the Attraction the pages use. The mapping
 *  lives in exactly one place so the place page, the browse and search all read a row
 *  the same way (including the dateToYmd boundary: a DB `date` arrives as a JS Date). */
function mapAttractionRow(r:any):Attraction{
 return{id:Number(r.id),slug:r.slug,name:r.name,town:r.town,category:r.category,address:r.address,
  latitude:r.latitude==null?null:Number(r.latitude),longitude:r.longitude==null?null:Number(r.longitude),
  website:r.website,summaryLine:r.summary_line,hoursUrl:r.hours_url,setting:r.setting,paid:!!r.paid,freeAssumed:!!r.free_assumed||undefined,description:r.description||"",
  goodToKnow:r.good_to_know,imageUrl:r.image_url,photoUrl:r.photo_url,photoCredit:r.photo_credit,photoSource:r.photo_source,
  status:r.status||"published",untilDate:dateToYmd(r.until_date),photoStatus:r.photo_status,venueMatch:r.venue_match,lastChecked:dateToYmd(r.last_checked)};
}

/** All places, seeded first (best-effort) — the browse. No events attached; the
 *  place page is the one that wires those in. The gate applies here: drafts,
 *  photo-less rows and ended seasons never reach the browse. */
export async function listAttractions():Promise<Attraction[]>{
 await ensureSchemaSoft();
 await seedAttractions().catch(()=>{});
 const {rows}=await db.query(`select ${ATTRACTION_COLS}
  from attractions where ${PUBLISHED_SQL} order by name`).catch(()=>({rows:[]}));
 return rows.map(mapAttractionRow);
}

/** Places in one town ("Miami, FL" matches the "Miami" in the town field) — the
 *  "Places to go in <Town>" section on city pages. */
export async function listAttractionsByTown(town:string):Promise<Attraction[]>{
 const city=String(town||"").split(",")[0].trim().toLowerCase();
 if(!city)return[];
 const all=await listAttractions().catch(()=>[]);
 return all.filter(a=>a.town.split(",")[0].trim().toLowerCase()===city);
}

/** Places whose name matches the query — the search group below the dated results.
 *  Name only: a place is found by what it's called, not by its town. The gate
 *  applies here too: drafts, photo-less rows and ended seasons never match. */
export async function searchAttractions(q:string):Promise<Attraction[]>{
 const needle=String(q||"").trim().replace(/[%_]/g,"");
 if(needle.length<2)return[];
 await ensureSchemaSoft();
 await seedAttractions().catch(()=>{});
 const {rows}=await db.query(`select ${ATTRACTION_COLS}
  from attractions where ${PUBLISHED_SQL} and lower(name) like '%'||lower($1)||'%' order by name limit 8`,[needle]).catch(()=>({rows:[]}));
 return rows.map(mapAttractionRow);
}

export type AttractionDetail=Attraction&{events:AttractionEvent[]};

/** Load one place page by slug. Seeds first (best-effort: a write-blocked database still
 *  serves a row that is already there). Returns null for a bad slug, a missing place,
 *  a draft, or an ended season. A published place whose stored photo is missing
 *  self-heals here (one fetch); if the photo still cannot be stored, the page
 *  stays unavailable rather than rendering photo-less. */
export async function loadAttraction(slug:string):Promise<AttractionDetail|null>{
 if(!isAttractionSlug(slug))return null;
 await ensureSchemaSoft();
 await seedAttractions().catch(()=>{});
 const {rows}=await db.query(`select ${ATTRACTION_COLS}
  from attractions where slug=$1 and status='published' and (until_date is null or until_date>=current_date) limit 1`,[slug]).catch(()=>({rows:[]}));
 const r=rows[0];
 if(!r)return null;
 const a:Attraction=mapAttractionRow(r);
 // Photo self-heal: if the seed photo never stored, try once more. Bounded: only while
 // image_url is null, and a failure never breaks the page — it keeps the place
 // unpublished instead, with the reason on photo_status for the admin to see.
 if(!a.imageUrl&&a.photoUrl){
  try{
   const stored=await storeAdminPhotoFromUrl(a.photoUrl);
   if(stored){a.imageUrl=stored;a.photoStatus="stored";await db.query("update attractions set image_url=$1,photo_status='stored',updated_at=now() where id=$2",[stored,a.id]).catch(()=>{});}
   else{await db.query("update attractions set photo_status=$1,updated_at=now() where id=$2",[`failed: ${imagesLib.lastAdminPhotoError||"could not store that photo"}`,a.id]).catch(()=>{});return null;}
  }catch{return null;}
 }
 if(!a.imageUrl)return null;
 // "Upcoming events here": venue rows are per name+address, so one place can hold several
 // — match every venue row whose normalized name is the place's venue_match, and pull
 // active upcoming events at any of them. No venue row yet (Tinez Farms has no events on
 // the site) simply means an empty list, not an error.
 let venueIds:number[]=[];
 if(a.venueMatch){
  const v=await db.query("select id from venues where btrim(regexp_replace(lower(name),'[^a-z0-9]+',' ','g'))=$1",[a.venueMatch]).catch(()=>({rows:[]}));
  venueIds=v.rows.map((x:any)=>Number(x.id)).filter((n:number)=>Number.isFinite(n));
 }
 const evRows=venueIds.length?(await db.query(`select e.id,e.title,e.start_at,e.timezone from events e
  where e.status='active' and e.venue_id=any($1) and e.start_at>=now()-interval '3 hours' order by e.start_at limit 12`,[venueIds]).catch(()=>({rows:[]}))).rows:[];
 const events:AttractionEvent[]=evRows.map((x:any)=>({id:Number(x.id),title:String(x.title),start:new Date(x.start_at),timezone:x.timezone||null}));
 return{...a,events};
}

