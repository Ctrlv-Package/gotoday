// Local attractions ("Places to go"): hand-curated places, never mixed into the dated
// event feed. One canonical row per place (name+town), seeded from a code list below —
// NOT columns on the venues table: venue rows are created per name+address by ingestion
// (one place can hold several rows), so a column would need backfilling and deduping per
// row; a curated list keyed on the place SLUG is the precise mechanism (the same reason
// lib/venueAdmission.ts gives for its name-keyed seed list). The seed is the source of
// truth for what exists; the table is where the page reads it from (and where the 2C
// freshness loop will re-verify it). A seed row is inserted only when its slug is missing,
// so a curated edit in the database is never overwritten by the code.
import {db} from "./db";
import {ensureSchema,ensureSchemaSoft} from "./schema";
import {storeAdminPhotoFromUrl} from "./images";
import {dateToYmd,isAttractionSlug} from "./attractionsPure";

export type AttractionSeed={
 slug:string;name:string;town:string;category:string;address:string;
 latitude:number|null;longitude:number|null;website:string;hours:string;
 setting:"indoor"|"outdoor"|"both"|null;
 paid:boolean;priceText:string|null;description:string;goodToKnow:string|null;
 photoUrl:string|null;venueMatch:string;lastChecked:string;
};

export type Attraction={
 id:number;slug:string;name:string;town:string;category:string;address:string|null;
 latitude:number|null;longitude:number|null;website:string|null;hours:string|null;
 setting:string|null;
 paid:boolean;priceText:string|null;description:string;goodToKnow:string|null;
 imageUrl:string|null;photoUrl:string|null;venueMatch:string|null;lastChecked:string|null;
};

export type AttractionEvent={id:number;title:string;start:Date;timezone:string|null};

// Pure helpers live in ./attractionsPure (no database, no server-only imports)
// so the PlaceCard client component can use them too — re-exported here so
// server code and tests keep importing from this module.
export {isAttractionSlug,normVenueName,admissionLabel,distanceText,dateToYmd,
 PLACE_CATEGORIES,categoryLabel,visitorFromHeaders,DEFAULT_VISITOR,milesToPlace,
 sortPlacesByDistance,parseHours,isOpenOn,isOpenDuring,TIME_BUCKETS,rangeDays,
 placeMatchesFilters} from "./attractionsPure";

// ---- The seed list ----
// Every entry lands here only with hours and prices verified from the place's own
// website or its own ticketing, checked the day it was added (see `lastChecked`).
// NEVER invent a price: a place known to charge whose price could NOT be verified is
// seeded with paid:true and priceText:null ("Price not listed"), and a place whose
// charging is itself unknown is not seeded at all until verified.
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
  hours:"Tue–Sun 10 AM–5 PM; closed Mondays",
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
  priceText:"$13 adult, $10 child (2–12) weekdays; $17 adult, $15 child (2–12) weekends",
  description:"A small, family-owned farm in Miami's Redland farming district, growing fresh, naturally grown produce and hosting seasonal family events. Meet the animals in the barnyard, ride the tubing slide and zipline, and pick up farm-fresh food — with scenic photo spots throughout the farm.",
  goodToKnow:"Hours and admission change with the season — check the farm's site before you go. Open later during seasonal events: Christmas at the Farm runs to 7 PM on Fri–Sun.",
  // The farm's own current-season ticketing art (Santa & the Grinch at the farm).
  // Seasonal image: refresh it at the next check when the season changes.
  photoUrl:"https://cdn.simpletix.com/b046a1b0-69ec-48a1-aa98-7df07177106c/shows/FaceBook_IMG1129.jpg",
  venueMatch:"tinez farms",
  lastChecked:"2026-12-24",
 },
];

/** Insert the seed rows that are missing (never overwrites a row already there).
 *  Stores each new row's own photo as an admin photo (protected from the image purge),
 *  so the place page never renders photo-less. A photo failure never fails the seed. */
export async function seedAttractions():Promise<void>{
 await ensureSchema();
 const existing=new Set((await db.query("select slug from attractions").catch(()=>({rows:[]}))).rows.map((r:any)=>String(r.slug)));
 for(const s of ATTRACTION_SEED){
  if(existing.has(s.slug))continue;
  const ins=await db.query(`insert into attractions(slug,name,town,category,address,latitude,longitude,website,hours,setting,paid,price_text,description,good_to_know,photo_url,venue_match,last_checked)
   values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) on conflict(slug) do nothing returning id`,
   [s.slug,s.name,s.town,s.category,s.address,s.latitude,s.longitude,s.website,s.hours,s.setting,s.paid,s.priceText,s.description,s.goodToKnow,s.photoUrl,s.venueMatch,s.lastChecked]).catch(()=>({rows:[]}));
  const id=ins.rows[0]?.id;
  // Backfill the setting for rows seeded before the column existed — only where
  // it is still null, so a curated edit in the database is never overwritten.
  await db.query("update attractions set setting=$1,updated_at=now() where slug=$2 and setting is null",[s.setting,s.slug]).catch(()=>{});
  if(id!=null&&s.photoUrl){
   try{
    const stored=await storeAdminPhotoFromUrl(s.photoUrl);
    if(stored)await db.query("update attractions set image_url=$1,updated_at=now() where id=$2",[stored,id]);
   }catch{}
  }
  existing.add(s.slug);
 }
}

/** One row from the attractions table -> the Attraction the pages use. The mapping
 *  lives in exactly one place so the place page, the browse and search all read a row
 *  the same way (including the dateToYmd boundary: a DB `date` arrives as a JS Date). */
function mapAttractionRow(r:any):Attraction{
 return{id:Number(r.id),slug:r.slug,name:r.name,town:r.town,category:r.category,address:r.address,
  latitude:r.latitude==null?null:Number(r.latitude),longitude:r.longitude==null?null:Number(r.longitude),
  website:r.website,hours:r.hours,setting:r.setting,paid:!!r.paid,priceText:r.price_text,description:r.description||"",
  goodToKnow:r.good_to_know,imageUrl:r.image_url,photoUrl:r.photo_url,venueMatch:r.venue_match,lastChecked:dateToYmd(r.last_checked)};
}

/** All places, seeded first (best-effort) — the browse. No events attached; the
 *  place page is the one that wires those in. */
export async function listAttractions():Promise<Attraction[]>{
 await ensureSchemaSoft();
 await seedAttractions().catch(()=>{});
 const {rows}=await db.query(`select id,slug,name,town,category,address,latitude,longitude,website,hours,setting,paid,price_text,description,good_to_know,image_url,photo_url,venue_match,last_checked
  from attractions order by name`).catch(()=>({rows:[]}));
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
 *  Name only: a place is found by what it's called, not by its town. */
export async function searchAttractions(q:string):Promise<Attraction[]>{
 const needle=String(q||"").trim().replace(/[%_]/g,"");
 if(needle.length<2)return[];
 await ensureSchemaSoft();
 await seedAttractions().catch(()=>{});
 const {rows}=await db.query(`select id,slug,name,town,category,address,latitude,longitude,website,hours,setting,paid,price_text,description,good_to_know,image_url,photo_url,venue_match,last_checked
  from attractions where lower(name) like '%'||lower($1)||'%' order by name limit 8`,[needle]).catch(()=>({rows:[]}));
 return rows.map(mapAttractionRow);
}

export type AttractionDetail=Attraction&{events:AttractionEvent[]};

/** Load one place page by slug. Seeds first (best-effort: a write-blocked database still
 *  serves a row that is already there). Returns null for a bad slug or a missing place. */
export async function loadAttraction(slug:string):Promise<AttractionDetail|null>{
 if(!isAttractionSlug(slug))return null;
 await ensureSchemaSoft();
 await seedAttractions().catch(()=>{});
 const {rows}=await db.query(`select id,slug,name,town,category,address,latitude,longitude,website,hours,setting,paid,price_text,description,good_to_know,image_url,photo_url,venue_match,last_checked
  from attractions where slug=$1 limit 1`,[slug]).catch(()=>({rows:[]}));
 const r=rows[0];
 if(!r)return null;
 const a:Attraction=mapAttractionRow(r);
 // Photo self-heal: if the seed photo never stored, try once more. Bounded: only while
 // image_url is null, and a failure never breaks the page.
 if(!a.imageUrl&&a.photoUrl){
  try{
   const stored=await storeAdminPhotoFromUrl(a.photoUrl);
   if(stored){await db.query("update attractions set image_url=$1,updated_at=now() where id=$2",[stored,a.id]);a.imageUrl=stored;}
  }catch{}
 }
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

