import {test} from "node:test";
import assert from "node:assert/strict";
import {db} from "../lib/db";
import {choosePlace} from "../lib/places";
import {mergeCopy} from "../app/api/events/route";
import {backfillWeekendBroward,WB_SOURCE_NAME,MAX_WB_BACKFILLS_PER_RUN} from "../lib/weekendBrowardBackfill";

// Two fixes, one change (Pedro, Dec 21, 2026):
//  1. A program on one day at several places of one organizer (library branches) is one
//     card — but the card showed the earliest-ingested session's venue with the card's own
//     time, a session that doesn't exist ("Southwest Regional Library" with Weston's 12:30
//     time). The card now shows its own row's venue; the other branches stay discoverable
//     through "+N more". The collapse key is unchanged: still one card per program per day.
//  2. The Weekend Broward calendar enrichment only ran on flyers from the latest 15 posts,
//     so a flyer older than that window never gained its end time, street address, or Free.
//     The morning housekeeping now re-runs the same enrichment over the stored rows.
// The review of that change (Dec 21) found three more defects in the backfill, fixed here:
//  1. A row already Free with the assumed-Free warning kept the warning forever, even
//     when the feed verified it — the warning now clears whenever the site rule verifies
//     a row free. Verified Free renders plain "Free" with NO warning, ever.
//  2. The newest 60 candidates were re-selected every run, so unmatched rows blocked
//     older rows behind them — attempts are now recorded and the selection rotates by
//     fewest attempts first.
//  3. The 20 s processing budget started before the ~35 MB calendar download, so a
//     slow fetch could eat it before any row was processed — the budget now starts
//     after the fetch.
// Every rule here is general: no fixture names a fix for one event.

// ---- Fix 1: choosePlace prefers the card's own row ----

// Listing ids are strings in production: pg returns bigint as string (events.id is
// bigint), while the route passes a numeric preferId. The mocks must carry string
// ids or the preference matches in tests and never matches live.
const branch=(id:string,venue:string)=>({id,venue,address:"",city:"Weston, FL",source:"Broward County Library"});
const twoBranches=[branch("9838000","Southwest Regional Library"),branch("9838151","Weston Branch")];

test("card venue: the card's own row wins a score tie (Weston 12:30, not Southwest 10:30)",()=>{
 assert.equal(choosePlace(twoBranches,9838151)?.venue,"Weston Branch");
});

test("card venue: a more specific place still beats the preferred row",()=>{
 const places=[branch("9838151","Weston Branch"),{id:"9838000",venue:"Southwest Regional Library",address:"1400 W Sunrise Blvd",city:"Weston, FL",source:"Broward County Library"}];
 assert.equal(choosePlace(places,9838151)?.venue,"Southwest Regional Library");
});

test("card venue: without a preferred row the oldest listing wins, as before",()=>{
 assert.equal(choosePlace(twoBranches)?.venue,"Southwest Regional Library");
});

test("card venue: a preferred id that isn't in the list changes nothing",()=>{
 assert.equal(choosePlace(twoBranches,999999)?.venue,"Southwest Regional Library");
});

test("card venue: a single-venue card is unchanged",()=>{
 assert.equal(choosePlace([branch("9838151","Weston Branch")],9838151)?.venue,"Weston Branch");
 assert.equal(choosePlace([branch("9838151","Weston Branch")])?.venue,"Weston Branch");
});

// Regression (PR #94 card venue): the preference compared a numeric preferId with
// strict equality against string listing ids, so it never matched live and the card
// fell through to the oldest listing (Southwest). String ids + numeric preferId
// must return the preferred row.
test("card venue: string listing ids still match a numeric preferId (pg bigint)",()=>{
 const places=[{id:"9838000",venue:"Southwest Regional Library",address:"",city:"Weston, FL",source:"Broward County Library"},{id:"9838151",venue:"Weston Branch",address:"",city:"Weston, FL",source:"Broward County Library"}];
 assert.equal(choosePlace(places,9838151)?.venue,"Weston Branch");
});

// ---- Fix 1: the grouped card, through the route's own merge + place lines ----

// One card per program per day (route.ts:193), then the card's own row's venue
// (route.ts:240-242): the same two calls the route makes, in the same order.
function groupCard(rows:any[]){
 const g=[...rows].sort((a,b)=>a.distanceMiles-b.distanceMiles);
 const venues=new Set(g.map(x=>x.venue));
 let m={...g[0]};for(const o of g.slice(1))m=mergeCopy(m,o);
 const card:any={...m,moreLocations:venues.size-1,otherVenues:[...venues].slice(1,6)};
 const places=card._places;
 // The old line: choosePlace(card._places) with no preferred row.
 const oldVenue=choosePlace(places||[])?.venue;
 const ownId=Number(String(card.id).replace(/^db-/,""));
 const pl=choosePlace(places||[],Number.isFinite(ownId)?ownId:undefined);
 if(pl){card.venue=pl.venue||"";card.address=pl.address||""}
 delete card._places;
 return{card,oldVenue};
}

const libRow=(over:any)=>({id:"db-9838151",title:"English Café",date:"2027-01-05",time:"12:30",venue:"Weston Branch",address:"",city:"Weston, FL",source:"Broward County Library",desc:"English conversation practice.",tags:["Classes"],facets:[],labels:[],distanceMiles:1,_pics:[],_likes:0,_series:[],_places:[{id:"9838151",venue:"Weston Branch",address:"",city:"Weston, FL",source:"Broward County Library"}],...over});

test("grouped card: one card per program per day shows its own row's venue and time, other branches under +N more",()=>{
 const {card,oldVenue}=groupCard([
  libRow({}),
  libRow({id:"db-9838000",time:"10:30",venue:"Southwest Regional Library",distanceMiles:5,_places:[{id:"9838000",venue:"Southwest Regional Library",address:"",city:"Weston, FL",source:"Broward County Library"}]}),
 ]);
 // The defect this fixes: the old line showed the earliest-ingested session's venue.
 assert.equal(oldVenue,"Southwest Regional Library");
 assert.equal(card.venue,"Weston Branch");
 assert.equal(card.time,"12:30");
 assert.equal(card.moreLocations,1);
 assert.deepEqual(card.otherVenues,["Southwest Regional Library"]);
});

test("grouped card: a single-venue program is one card with no +N more",()=>{
 const {card}=groupCard([libRow({})]);
 assert.equal(card.venue,"Weston Branch");
 assert.equal(card.moreLocations,0);
 assert.deepEqual(card.otherVenues,[]);
});

// ---- Fix 2: backfillWeekendBroward over stored rows ----

const ICS=(events:string)=>`BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n${events}END:VCALENDAR\r\n`;
const VEVENT=(summary:string,location:string,dtstart:string,dtend?:string)=>`BEGIN:VEVENT\r\nUID:test-${summary}-${dtstart}\r\nDTSTART:${dtstart}\r\n${dtend?`DTEND:${dtend}\r\n`:""}SUMMARY:${summary}\r\nLOCATION:${location}\r\nEND:VEVENT\r\n`;

function wbRow(over:any={}){return{id:8610614,external_id:"wb-ig-1",title:"Switch n Whisky",description:"Live music at Cagney's.",start_at:"2026-12-12T20:00:00-05:00",end_at:null,local_date:"2026-12-12",timezone:"America/New_York",city:"Davie, FL",category:"Local",genre:"Community Event",event_type:"event",tags:["Music"],is_free:false,free_assumed:false,price_text:null,image_url:null,official_url:"https://www.instagram.com/p/x/",source_url:null,age_min:null,age_max:null,registration_url:null,registration_text:null,recurrence:null,latitude:26.075,longitude:-80.245,likes:null,good_to_know:null,venue:"Cagney's House of Rock Saloon",venue_address:null,...over}}

async function runBackfillWB(candidates:any[],opts:{ics?:string;fetchImpl?:(url:string)=>Promise<Response>;selectImpl?:(all:any[],tries:Map<number,number>)=>any[]}={},state?:{tries:Map<number,number>}){
 const origQuery=(db as any).query,origFetch=globalThis.fetch;
 const saves:any[]=[],recorded:number[]=[],attempted:number[]=[],fetchCalls:string[]=[],sqls:string[]=[];
 const tries=state?.tries??new Map<number,number>();
 (db as any).query=async(sql:string,params?:any[])=>{
  if(typeof sql!=="string")return{rows:[],rowCount:0};
  sqls.push(sql);
  if(sql.includes("create table if not exists weekend_broward_backfills"))return{rows:[],rowCount:0};
  if(sql.includes("select id from sources where name="))return{rows:[{id:42}]};
  if(sql.includes("from events e join sources s"))return{rows:opts.selectImpl?opts.selectImpl(candidates,tries):candidates};
  if(sql.includes("insert into weekend_broward_backfill_attempts")){attempted.push(params![0]);tries.set(params![0],(tries.get(params![0])||0)+1);return{rowCount:1}}
  if(sql.includes("select id from venues where name="))return{rows:[{id:555}],rowCount:1};
  if(sql.includes("select status from events where fingerprint="))return{rows:[]};
  if(sql.includes("insert into events(")){saves.push(params||[]);return{rowCount:1}}
  if(sql.includes("insert into weekend_broward_backfills")){recorded.push(params![0]);return{rowCount:1}}
  return{rows:[],rowCount:0};
 };
 (globalThis as any).fetch=async(url:string)=>{
  fetchCalls.push(url);
  if(opts.fetchImpl)return opts.fetchImpl(url);
  const text=opts.ics??"";
  return new Response(text,{status:200,headers:{"content-type":"text/calendar","content-length":String(new TextEncoder().encode(text).length)}});
 };
 try{const out=await backfillWeekendBroward();return{out,saves,recorded,attempted,fetchCalls,sqls}}
 finally{(db as any).query=origQuery;(globalThis as any).fetch=origFetch}
}

const wbFeed=(date:string)=>ICS(VEVENT("Switch n Whisky at Cagney's House of Rock in Davie","Cagney's House of Rock Saloon, 5981 S University Dr, Davie, FL 33328",`${date.replace(/-/g,"")}T200000`,`${date.replace(/-/g,"")}T235900`));

test("wb backfill: a stored row gains the end time, street address, and Free from the calendar feed",async()=>{
 const {out,saves,recorded,fetchCalls}=await runBackfillWB([wbRow()],{ics:wbFeed("2026-12-12")});
 assert.deepEqual(out,{fixed:1,skipped:0,failed:0});
 assert.equal(fetchCalls.length,1);
 assert.ok(fetchCalls[0].includes("calendar.google.com"));
 assert.equal(saves.length,1);
 const p=saves[0];
 assert.equal(p[2],"Switch n Whisky");           // the same event, round-tripped
 assert.equal(p[26],"2026-12-12");
 assert.equal(new Date(p[5]).toISOString(),"2026-12-13T04:59:00.000Z"); // end 11:59 PM EST
 assert.equal(p[6],555);                         // the venue row (now with the street address)
 assert.equal(p[12],true);                       // Free
 assert.equal(p[35],false);                      // verified Free: no assumed-Free warning
 assert.ok((p[11] as string[]).includes("Free"));
 assert.deepEqual(recorded,[8610614]);            // fixed once, never retried
});

test("wb backfill: a row the feed matches but changes nothing is skipped, not re-saved — and recorded",async()=>{
 // Already has the street address and Free; the feed event carries no end time and no
 // street number, so the enrichment adds nothing.
 const ics=ICS(VEVENT("Switch n Whisky at Cagney's House of Rock in Davie","Cagney's House of Rock Saloon","20261213T200000"));
 const row=wbRow({id:8610615,local_date:"2026-12-13",start_at:"2026-12-13T20:00:00-05:00",venue_address:"5981 S University Dr, Davie, FL 33328",is_free:true});
 const {out,saves,recorded}=await runBackfillWB([row],{ics});
 assert.deepEqual(out,{fixed:0,skipped:1,failed:0});
 assert.equal(saves.length,0);
 assert.deepEqual(recorded,[8610615]);
});

test("wb backfill: a row the feed doesn't match is left alone and not recorded",async()=>{
 const row=wbRow({id:8610616,title:"Band Nobody Booked",local_date:"2026-12-14",start_at:"2026-12-14T20:00:00-05:00"});
 const {out,saves,recorded}=await runBackfillWB([row],{ics:wbFeed("2026-12-12")});
 assert.deepEqual(out,{fixed:0,skipped:0,failed:1});
 assert.equal(saves.length,0);
 assert.deepEqual(recorded,[]);
});

test("wb backfill: the per-run cap is respected (20 saved, the rest left for the next run)",async()=>{
 const dates=Array.from({length:25},(_,i)=>`2027-01-${String(5+i).padStart(2,"0")}`);
 const rows=dates.map((d,i)=>wbRow({id:9000000+i,title:`Band ${String(i+1).padStart(2,"0")}`,local_date:d,start_at:`${d}T20:00:00-05:00`,venue:`Venue ${String(i+1).padStart(2,"0")}`}));
 const ics=ICS(dates.map((d,i)=>VEVENT(`Band ${String(i+1).padStart(2,"0")} at Venue ${String(i+1).padStart(2,"0")}`,`Venue ${String(i+1).padStart(2,"0")}, 100 Main St, Davie, FL 33328`,`${d.replace(/-/g,"")}T200000`,`${d.replace(/-/g,"")}T230000`)).join(""));
 const {out,saves,recorded}=await runBackfillWB(rows,{ics});
 assert.equal(MAX_WB_BACKFILLS_PER_RUN,20);
 assert.equal(out.fixed,20);
 assert.equal(saves.length,20);
 assert.equal(recorded.length,20);
 assert.deepEqual(recorded,rows.slice(0,20).map(r=>r.id));
});

test("wb backfill: a failed feed fetch never fails the run",async()=>{
 const {out,saves,recorded}=await runBackfillWB([wbRow({id:8610617,local_date:"2026-12-15",start_at:"2026-12-15T20:00:00-05:00"})],{fetchImpl:async()=>{throw new Error("boom")}});
 assert.deepEqual(out,{fixed:0,skipped:0,failed:1});
 assert.equal(saves.length,0);
 assert.deepEqual(recorded,[]);
});

// ---- Review fixes (Dec 21): the assumed-Free warning, the rotation, the budget ----

test("wb backfill: an already-Free row the feed verifies gets its assumed-Free warning cleared",async()=>{
 const row=wbRow({id:8610618,local_date:"2026-12-12",start_at:"2026-12-12T20:00:00-05:00",is_free:true,free_assumed:true});
 const {out,saves,recorded}=await runBackfillWB([row],{ics:wbFeed("2026-12-12")});
 assert.deepEqual(out,{fixed:1,skipped:0,failed:0});
 assert.equal(saves.length,1);
 assert.equal(saves[0][12],true);   // still Free
 assert.equal(saves[0][35],false);  // verified Free: no assumed-Free warning
 assert.deepEqual(recorded,[8610618]);
});

test("wb backfill: a matched row the feed does NOT verify free keeps the assumed-Free warning",async()=>{
 const row=wbRow({id:8610619,local_date:"2026-12-12",start_at:"2026-12-12T20:00:00-05:00",is_free:true,free_assumed:true,price_text:"$10"});
 const {out,saves,recorded}=await runBackfillWB([row],{ics:wbFeed("2026-12-12")});
 assert.deepEqual(out,{fixed:1,skipped:0,failed:0});
 assert.equal(saves.length,1);
 assert.equal(saves[0][35],true);   // a price on the flyer: not verified free, warning stays
 assert.deepEqual(recorded,[8610619]);
});

test("wb backfill: clearing the assumed-Free warning alone is a change worth saving",async()=>{
 // Already has the end time and the street address, so the feed adds nothing — the only
 // change is the warning coming off. (A row this complete wouldn't be selected as a
 // candidate in production; the harness bypasses the select, and the point here is the
 // changed-check: the save must not be skipped just because is_free didn't move.)
 const row=wbRow({id:8610620,local_date:"2026-12-12",start_at:"2026-12-12T20:00:00-05:00",end_at:"2026-12-12T23:59:00-05:00",venue_address:"5981 S University Dr, Davie, FL 33328",is_free:true,free_assumed:true});
 const {out,saves,recorded}=await runBackfillWB([row],{ics:wbFeed("2026-12-12")});
 assert.deepEqual(out,{fixed:1,skipped:0,failed:0});
 assert.equal(saves.length,1);
 assert.equal(saves[0][35],false);
 assert.deepEqual(recorded,[8610620]);
});

test("wb backfill: unmatched rows don't block the backlog — an older matching row is reached on the next run",async()=>{
 // 65 newest rows the feed never matches, plus one older row it does. The first run can
 // only see 60 candidates, so without rotation the older row would never be reached.
 const newest=Array.from({length:65},(_,i)=>{const d=`2027-02-${String(1+(i%28)).padStart(2,"0")}`;return wbRow({id:9100000+i,title:`Unmatched ${i}`,local_date:d,start_at:`${d}T20:00:00-05:00`})});
 const older=wbRow({id:9200000,local_date:"2026-12-12",start_at:"2026-12-12T20:00:00-05:00"});
 const all=[...newest,older];
 const state={tries:new Map<number,number>()};
 // Mirror the selection's ordering (fewest attempts first, then newest first, 60/run):
 // the harness can't run the SQL, so the mock applies the same order the query states.
 const selectImpl=(rows:any[],tries:Map<number,number>)=>[...rows].sort((a,b)=>((tries.get(a.id)||0)-(tries.get(b.id)||0))||(a.local_date<b.local_date?1:a.local_date>b.local_date?-1:a.id-b.id)).slice(0,60);
 const feed=wbFeed("2026-12-12");
 const first=await runBackfillWB(all,{ics:feed,selectImpl},state);
 assert.deepEqual(first.out,{fixed:0,skipped:0,failed:60});
 assert.equal(first.saves.length,0);
 assert.deepEqual(first.recorded,[]);
 assert.equal(first.attempted.length,60); // every unmatched row was attempted, so the next run rotates past them
 const second=await runBackfillWB(all,{ics:feed,selectImpl},state);
 assert.deepEqual(second.out,{fixed:1,skipped:0,failed:59});
 assert.ok(second.recorded.includes(9200000));
 // And the selection the code actually issues orders by fewest attempts first.
 assert.ok(second.sqls.some(s=>s.includes("from events e join sources s")&&s.includes("coalesce(a.tries,0)")));
});

test("wb backfill: a slow feed fetch doesn't eat the processing budget",async()=>{
 // The ~35 MB calendar can take up to a minute to download; the 20 s budget is for
 // processing rows, not for the fetch. Simulate a feed that takes 25 s: with the old
 // clock (started before the fetch) the run would break before touching a row.
 const origNow=Date.now;let now=1_700_000_000_000;Date.now=()=>now;
 try{
  const {out,saves,recorded}=await runBackfillWB([wbRow({id:8610621,local_date:"2026-12-20",start_at:"2026-12-20T20:00:00-05:00"})],{
   fetchImpl:async()=>{
    now+=25_000;
    const text=wbFeed("2026-12-20");
    return new Response(text,{status:200,headers:{"content-type":"text/calendar","content-length":String(new TextEncoder().encode(text).length)}});
   },
  });
  assert.deepEqual(out,{fixed:1,skipped:0,failed:0});
  assert.equal(saves.length,1);
  assert.deepEqual(recorded,[8610621]);
 }finally{Date.now=origNow}
});
