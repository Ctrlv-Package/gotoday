import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {parseIcsText} from "../lib/sources/generic";
import {titlesMatch,matchFeedEvent,streetAddress,enrichFlyerEvents} from "../lib/sources/feedEnrich";
import type {FeedEvent} from "../lib/sources/feedEnrich";
import {tribeIcsLocal,fetchTribeIcsFeed,bonnetRecordsToFeed,cmonRecordsToFeed,BONNET_HOUSE_ICS_URL,CMON_ICS_URL,BONNET_HOUSE_USERNAME,CMON_USERNAME} from "../lib/sources/tribeEnrich";
import {parseCivicPlusLocation,civicPlusRecordsToFeed,PBG_ICS_URL,SOMI_ICS_URL,PALM_BEACH_GARDENS_USERNAME,SOUTH_MIAMI_USERNAME} from "../lib/sources/civicPlusIcs";
import {doralRowToFeed,CITYPLACE_DORAL_API_URL,CITYPLACE_DORAL_USERNAME} from "../lib/sources/cityPlaceDoral";
import {normalize} from "../lib/ingestion/utils";
import {costLabel} from "../lib/facets";
import type {EventRecord} from "../lib/ingestion/types";

// Fixtures: real excerpts from the five live feeds (Dec 12, 2026).
// - bonnet-house-dec26.ics: Bonnet House Tribe .ics (Yoga x4, ZimSculpt Opening, Spring Family
//   Day, Concerts On the Veranda). Concerts is TZID=UTC in the real feed although 18:00 is local.
// - cmon-dec26.ics: CMON Tribe .ics, tribe-bar-date=2026-12-01 (Jingle Bell Bash, Winter Camp,
//   Museum Closed, Noon Year's Eve — the last TZID=UTC, 10:00 local).
// - pbg-civicplus.ics / south-miami-civicplus.ics: CivicPlus ICS, catID=23 (LOCATION is
//   "Venue - street town FL zip", DESCRIPTION is only the event-page URL).
// - cityplace-doral.json: Mallmaverick API rows (Holiday Carnival, Season of Sparkle span,
//   Christmas Race, one draft row), trimmed to the fields the mapper reads.
const BONNET_ICS=readFileSync(new URL("./fixtures/bonnet-house-dec26.ics",import.meta.url),"utf8");
const CMON_ICS=readFileSync(new URL("./fixtures/cmon-dec26.ics",import.meta.url),"utf8");
const PBG_ICS=readFileSync(new URL("./fixtures/pbg-civicplus.ics",import.meta.url),"utf8");
const SOMI_ICS=readFileSync(new URL("./fixtures/south-miami-civicplus.ics",import.meta.url),"utf8");
const DORAL_JSON:any[]=JSON.parse(readFileSync(new URL("./fixtures/cityplace-doral.json",import.meta.url),"utf8"));

const BONNET_CFG={url:BONNET_HOUSE_ICS_URL,source:"Bonnet House Museum & Gardens · Instagram",idPrefix:"bh-tribe",city:"Fort Lauderdale, FL",venue:"Bonnet House Museum & Gardens",tz:"America/New_York"};
const CMON_CFG={url:CMON_ICS_URL,source:"Golisano Children's Museum of Naples · Instagram",idPrefix:"cmon-tribe",city:"Naples, FL",venue:"Golisano Children's Museum of Naples",tz:"America/New_York"};
const PBG_CFG={url:PBG_ICS_URL,source:"City of Palm Beach Gardens · Instagram",idPrefix:"pbg-ics",city:"Palm Beach Gardens, FL",venue:"City of Palm Beach Gardens",tz:"America/New_York",page:"https://www.pbgfl.gov/calendar.aspx"};
const SOMI_CFG={url:SOMI_ICS_URL,source:"City of South Miami · Instagram",idPrefix:"somi-ics",city:"South Miami, FL",venue:"City of South Miami",tz:"America/New_York",page:"https://www.somifl.gov/calendar.aspx"};

const flyer=(over:Partial<EventRecord>={}):EventRecord=>({id:"ig-test-2026-12-19",title:"Holiday Carnival Event",city:"Doral, FL",venue:"CityPlace Doral",date:"2026-12-19",time:"15:00:00",url:"https://www.instagram.com/p/xyz/",source:"CityPlace Doral · Instagram",category:"Family",genre:"Venue Event",desc:"Posted by @cityplacedoral.",tags:["Family","Local"],emoji:"🎉",eventType:"event",...over});

test("feed identity: the five verified feed URLs and usernames",()=>{
 assert.equal(BONNET_HOUSE_USERNAME,"bonnethouse");
 assert.equal(CMON_USERNAME,"childrensmuseumofnaples");
 assert.equal(PALM_BEACH_GARDENS_USERNAME,"cityofpbg");
 assert.equal(SOUTH_MIAMI_USERNAME,"somiamigov");
 assert.equal(CITYPLACE_DORAL_USERNAME,"cityplacedoral");
 assert.equal(BONNET_HOUSE_ICS_URL,"https://www.bonnethouse.org/?post_type=tribe_events&ical=1&eventDisplay=list");
 assert.equal(CMON_ICS_URL,"https://www.cmon.org/calendar/?ical=1");
 assert.equal(PBG_ICS_URL,"https://www.pbgfl.gov/common/modules/iCalendar/iCalendar.aspx?catID=23&feed=calendar");
 assert.equal(SOMI_ICS_URL,"https://www.somifl.gov/common/modules/iCalendar/iCalendar.aspx?catID=23&feed=calendar");
 assert.equal(CITYPLACE_DORAL_API_URL,"https://api.mallmaverick.com/properties/803/events");
});

// ---------- Tribe: the UTC-label trap ----------
test("tribeIcsLocal rewrites the mislabeled UTC times to local; without it the times are wrong",()=>{
 const raw=parseIcsText(BONNET_ICS,BONNET_CFG,"2027-03-01","2027-03-31");
 const concertRaw=raw.find(f=>f.title.startsWith("Concerts"))!;
 assert.equal(concertRaw.time,"14:00:00");   // 18:00Z read as UTC is 2 PM EDT — wrong for a 6 PM concert
 assert.equal(concertRaw.endTime,"17:00:00");
 const fixed=parseIcsText(tribeIcsLocal(BONNET_ICS),BONNET_CFG,"2027-03-01","2027-03-31");
 const concert=fixed.find(f=>f.title.startsWith("Concerts"))!;
 assert.equal(concert.date,"2027-03-18");
 assert.equal(concert.time,"18:00:00");   // the site's own REST API agrees: 18:00 local
 assert.equal(concert.endTime,"21:00:00");
 assert.equal(concert.address,"Bonnet House Museum & Gardens, 900 N. Birch Road, Fort Lauderdale, FL, 33304");
 assert.equal(concert.url,"https://www.bonnethouse.org/event/concerts-on-the-veranda/");
 // Only DTSTART/DTEND lines are rewritten; an already-correct TZID is untouched.
 assert.equal(tribeIcsLocal("DTSTART;TZID=America/New_York:20270318T180000"),"DTSTART;TZID=America/New_York:20270318T180000");
 assert.ok(!tribeIcsLocal(BONNET_ICS).includes("TZID=UTC:"));
});

test("bonnet feed keeps public events and drops the recurring classes/workshops",()=>{
 const feed=bonnetRecordsToFeed(parseIcsText(tribeIcsLocal(BONNET_ICS),BONNET_CFG,"2027-01-01","2027-05-31"));
 assert.equal(feed.length,3);   // 7 fixture rows minus 4 Yoga (Adult Classes)
 assert.ok(!feed.some(f=>/yoga/i.test(f.title)));
 const concert=feed.find(f=>f.title.startsWith("Concerts"))!;
 assert.equal(concert.time,"18:00:00");
 assert.equal(concert.endTime,"21:00:00");
 assert.ok((concert.desc||"").includes("$55")||(concert.desc||"").includes("$60"));
 const family=feed.find(f=>f.title.startsWith("Spring Family Day"))!;
 assert.equal(family.date,"2027-03-13");
 assert.equal(family.endTime,"14:00:00");
});

test("cmon feed drops the closure notice and keeps the real events (multi-day camp included)",()=>{
 const feed=cmonRecordsToFeed(parseIcsText(tribeIcsLocal(CMON_ICS),CMON_CFG,"2026-12-01","2026-12-31"));
 assert.equal(feed.length,3);   // 4 fixture rows minus "Museum Closed"
 assert.ok(!feed.some(f=>/closed/i.test(f.title)));
 const noon=feed.find(f=>f.title.startsWith("Noon Year"))!;
 assert.equal(noon.date,"2026-12-31");
 assert.equal(noon.time,"10:00:00");   // TZID=UTC in the feed, 10:00 local per the REST API
 assert.equal(noon.endTime,"13:00:00");
 const camp=feed.find(f=>f.title.startsWith("Winter Camp"))!;
 assert.equal(camp.date,"2026-12-21");
 assert.equal(camp.time,"");
 assert.equal(camp.endTime,undefined);   // multi-day: no single-day end time
 assert.equal(camp.address,"Golisano Children’s Museum of Naples, 15080 Livingston Rd, Naples, Florida, 34109");
 const bash=feed.find(f=>f.title.startsWith("Jingle Bell Bash"))!;
 assert.equal(bash.date,"2026-12-05");
});

// ---------- CivicPlus ICS ----------
test("parseCivicPlusLocation reads both LOCATION shapes",()=>{
 assert.deepEqual(parseCivicPlusLocation("<p>Burns Road Playground</p> - 4404 Burns Road  Palm Beach Gardens FL 33410","Palm Beach Gardens"),
  {venue:"Burns Road Playground",address:"4404 Burns Road, Palm Beach Gardens, FL 33410"});
 assert.deepEqual(parseCivicPlusLocation(" - Burns Road Community Center 4404 Burns Road Palm Beach Gardens FL 33410","Palm Beach Gardens"),
  {venue:"Burns Road Community Center",address:"4404 Burns Road, Palm Beach Gardens, FL 33410"});
 assert.deepEqual(parseCivicPlusLocation(" - 10500 North Military Trail  Palm Beach Gardens FL 33410","Palm Beach Gardens"),
  {venue:"10500 North Military Trail",address:"10500 North Military Trail, Palm Beach Gardens, FL 33410"});
 assert.deepEqual(parseCivicPlusLocation("Palmer Park - 6100 SW 67 Ave.  South Miami FL 33143","South Miami"),
  {venue:"Palmer Park",address:"6100 SW 67 Ave., South Miami, FL 33143"});
 // An event in another town yields its venue name and no address — never a guessed address.
 assert.deepEqual(parseCivicPlusLocation("Some Hall - 1 Main St West Palm Beach FL 33401","Palm Beach Gardens"),
  {venue:"Some Hall - 1 Main St West Palm Beach FL 33401"});
});

test("palm beach gardens feed: end times + street addresses, page URL as the link, no description",()=>{
 const feed=civicPlusRecordsToFeed(parseIcsText(PBG_ICS,PBG_CFG,"2026-12-01","2027-06-30"),"Palm Beach Gardens");
 assert.equal(feed.length,3);
 const market=feed.find(f=>f.title.startsWith("The Gardens GreenMarket")&&f.date==="2026-12-13")!;
 assert.equal(market.time,"08:00:00");
 assert.equal(market.endTime,"13:00:00");
 assert.equal(market.venue,"10500 North Military Trail");
 assert.equal(market.address,"10500 North Military Trail, Palm Beach Gardens, FL 33410");
 assert.equal(market.url,"https://www.pbgfl.gov/calendar.aspx?EID=4592");
 assert.equal(market.desc,undefined);   // DESCRIPTION is only the page URL, never a description
 const fair=feed.find(f=>f.title.startsWith("Recreation Job Fair"))!;
 assert.equal(fair.date,"2026-12-19");
 assert.equal(fair.endTime,"12:00:00");
 assert.equal(fair.address,"4404 Burns Road, Palm Beach Gardens, FL 33410");
 assert.ok((fair.desc||"").startsWith("Join the team"));   // this row carries real prose, kept as the description
});

test("south miami feed: end times + street addresses",()=>{
 const feed=civicPlusRecordsToFeed(parseIcsText(SOMI_ICS,SOMI_CFG,"2026-12-01","2027-07-31"),"South Miami");
 assert.equal(feed.length,3);
 const july=feed.find(f=>f.title.includes("4th of July"))!;
 assert.equal(july.date,"2027-07-04");
 assert.equal(july.time,"18:00:00");
 assert.equal(july.endTime,"21:30:00");
 assert.equal(july.address,"6100 SW 67 Ave., South Miami, FL 33143");
 const tconnect=feed.find(f=>f.title.startsWith("TConnect"))!;
 assert.equal(tconnect.date,"2026-12-17");
 assert.equal(tconnect.endTime,"16:00:00");
 assert.equal(tconnect.address,"6130 Sunset Dr, South Miami, FL 33143");
});

// ---------- CityPlace Doral JSON ----------
test("doral mapper: UTC times become Eastern, the double slash is fixed, spans never set an end time",()=>{
 const rows=DORAL_JSON.map(doralRowToFeed).filter((x):x is FeedEvent=>!!x);
 assert.equal(rows.length,3);   // the draft row is skipped
 const carnival=rows.find(r=>r.title.startsWith("Holiday Carnival"))!;
 assert.equal(carnival.date,"2026-12-19");
 assert.equal(carnival.time,"15:00:00");   // 20:00Z = 3 PM EST
 assert.equal(carnival.endTime,"17:00:59");
 assert.equal(carnival.url,"https://www.cityplacedoral.com/events/cityplace-doral-holiday-carnival-event");
 assert.ok((carnival.desc||"").startsWith("Step right up"));
 assert.ok((carnival.image||"").startsWith("https://mallmaverick.imgix.net/"));
 const sparkle=rows.find(r=>r.title.startsWith("Season of Sparkle"))!;
 assert.equal(sparkle.date,"2026-12-01");
 assert.equal(sparkle.endDate,"2026-12-31");   // 2027-01-01T04:59:59Z is 11:59 PM Dec 31 local — a multi-day span
 assert.equal(sparkle.endTime,undefined);
 const race=rows.find(r=>r.title.startsWith("Doral Christmas Race"))!;
 assert.equal(race.date,"2026-12-20");
 assert.equal(race.time,"06:00:00");   // 11:00Z = 6 AM EST
 assert.equal(race.endTime,"10:00:59");
});

// ---------- Matcher ----------
test("matcher: exact, containment, word overlap; wrong date or wrong event never matches",()=>{
 const feed:FeedEvent[]=[
  {title:"Holiday Carnival Event",date:"2026-12-19",time:"15:00:00",endTime:"17:00:59",venue:"CityPlace Doral"},
  {title:"Tot Time: Lucky Little Leprechauns",date:"2027-03-19",time:"10:00:00",endTime:"11:00:00",venue:"Burns Road Community Center"},
  {title:"Live at the Amp! The Motowners- The Ultimate Motown Tribute Band",date:"2027-04-10",time:"19:00:00",endTime:"21:00:00",venue:"Veterans Park Amphitheater"},
 ];
 assert.ok(matchFeedEvent(feed,flyer({title:"CityPlace Doral's Holiday Carnival"})));
 assert.ok(matchFeedEvent(feed,flyer({title:"Tot Time",date:"2027-03-19",time:"10:00:00"})));
 assert.equal(matchFeedEvent(feed,flyer({title:"Holiday Carnival Event",date:"2026-12-20"})),undefined);
 assert.equal(matchFeedEvent(feed,flyer({title:"Holiday Market",date:"2026-12-19"})),undefined);
 // Same series, different band, same night: the band name decides, not "Live at the Amp!".
 assert.equal(matchFeedEvent(feed,flyer({title:"Live at the Amp! Landsharks",date:"2027-04-10",time:"19:00:00"})),undefined);
 assert.ok(matchFeedEvent(feed,flyer({title:"Live at the Amp! The Motowners",date:"2027-04-10",time:"19:00:00"})));
});

test("streetAddress keeps only the street part; a bare venue name yields nothing",()=>{
 assert.equal(streetAddress("Bonnet House Museum & Gardens, 900 N. Birch Road, Fort Lauderdale, FL, 33304"),"900 N. Birch Road, Fort Lauderdale, FL, 33304");
 assert.equal(streetAddress("Golisano Children’s Museum of Naples, 15080 Livingston Rd, Naples, Florida, 34109"),"15080 Livingston Rd, Naples, FL, 34109");
 assert.equal(streetAddress("Cagney's House of Rock Saloon"),undefined);
 assert.equal(streetAddress("900 N. Birch Road, Fort Lauderdale"),"900 N. Birch Road, Fort Lauderdale");
});

// ---------- Enrichment: proof cases ----------
test("enrichment fixes the Doral proof case: end time, description, page, image — cost untouched",()=>{
 const feed=DORAL_JSON.map(doralRowToFeed).filter((x):x is FeedEvent=>!!x);
 const events=[flyer()];
 const r=enrichFlyerEvents(events,feed);
 assert.equal(r.matched,1);
 assert.deepEqual(r.unmatched,[]);
 assert.equal(events[0].endTime,"17:00:59");
 assert.equal(events[0].address,undefined);   // the API carries no address: nothing invented
 assert.ok((events[0].desc||"").startsWith("Step right up"));
 assert.equal(events[0].url,"https://www.cityplacedoral.com/events/cityplace-doral-holiday-carnival-event");
 assert.ok((events[0].image||"").includes("Holiday_Carnival_2026"));
 assert.equal(events[0].isFree,undefined);   // no price info in the feed: cost is not touched
 assert.equal(r.priced,0);
 assert.equal(r.freed,0);
});

test("a multi-day span enriches description but never sets an end time",()=>{
 const feed=DORAL_JSON.map(doralRowToFeed).filter((x):x is FeedEvent=>!!x);
 const events=[flyer({id:"ig-test-2026-12-20",title:"Season of Sparkle",date:"2026-12-20",time:"",desc:"Posted by @cityplacedoral."})];
 const r=enrichFlyerEvents(events,feed);
 assert.equal(r.matched,1);
 assert.equal(events[0].endTime,undefined);
 assert.ok((events[0].desc||"").includes("Season of Sparkle"));
});

test("enrichment prices a Bonnet concert from the feed description and never overwrites",()=>{
 const feed=bonnetRecordsToFeed(parseIcsText(tribeIcsLocal(BONNET_ICS),BONNET_CFG,"2027-01-01","2027-05-31"));
 const events=[flyer({id:"ig-bonnethouse-concerts-2027-03-18",title:"Concerts On the Veranda",city:"Fort Lauderdale, FL",venue:"Bonnet House Museum & Gardens",date:"2027-03-18",time:"18:00:00",source:"Bonnet House Museum & Gardens · Instagram",desc:"Posted by @bonnethouse.",tags:["Arts & Theatre","Local"]})];
 const r=enrichFlyerEvents(events,feed,{costFromFeed:true});
 assert.equal(r.matched,1);
 assert.equal(r.priced,1);
 const e=events[0];
 assert.equal(e.endTime,"21:00:00");
 assert.equal(e.address,"900 N. Birch Road, Fort Lauderdale, FL, 33304");
 assert.ok((e.priceText||"").includes("$55"));
 assert.ok(e.tags.includes("Paid"));
 assert.ok(!e.tags.includes("Free"));
 // What the store and the card then do with it: the price survives, the overlay says Paid.
 const n=normalize(e);
 assert.ok((n.priceText||"").includes("$55"));
 assert.equal(costLabel(n.isFree===true,["Paid"] as any),"Paid");
});

test("enrichment never overwrites a flyer-sourced field",()=>{
 const feed=DORAL_JSON.map(doralRowToFeed).filter((x):x is FeedEvent=>!!x);
 const events=[flyer({endTime:"16:00:00",address:"1 Kept St, Doral, FL 33166",desc:"A full flyer description that says plenty about the carnival night.",image:"https://example.com/kept.jpg",url:"https://example.com/some-other-page"})];
 enrichFlyerEvents(events,feed);
 assert.equal(events[0].endTime,"16:00:00");
 assert.equal(events[0].address,"1 Kept St, Doral, FL 33166");
 assert.ok(events[0].desc.startsWith("A full flyer description"));
 assert.equal(events[0].image,"https://example.com/kept.jpg");
 // The one field the feed may upgrade is the link: an Instagram permalink gives way to the
 // official event page (the thin-lookup does the same); a real page of the flyer's own stays.
 assert.equal(events[0].url,"https://example.com/some-other-page");
});

test("an event the feed misses keeps its flyer data",()=>{
 const feed=civicPlusRecordsToFeed(parseIcsText(PBG_ICS,PBG_CFG,"2026-12-01","2027-06-30"),"Palm Beach Gardens");
 const events=[flyer({id:"ig-cityofpbg-12-days-2026-12-13",title:"12 Days of Savings",city:"Palm Beach Gardens, FL",venue:"4404 Burns Road",date:"2026-12-13",time:"",source:"City of Palm Beach Gardens · Instagram",desc:"Posted by @cityofpbg."})];
 const before=events.length;
 const r=enrichFlyerEvents(events,feed);
 assert.equal(events.length,before);
 assert.equal(r.matched,0);
 assert.equal(r.unmatched.length,1);
 assert.equal(events[0].endTime,undefined);
});

test("free rule: 'free admission' in the feed description marks the event free, and a priced flyer event is never flipped",()=>{
 const freeFeed:FeedEvent[]=[{title:"Community Picnic",date:"2026-12-19",time:"11:00:00",endTime:"14:00:00",venue:"Burns Road Community Center",desc:"Join us for a community picnic. Free admission for all ages.",url:"https://www.pbgfl.gov/calendar.aspx?EID=1"}];
 const events=[flyer({id:"ig-test-picnic",title:"Community Picnic",city:"Palm Beach Gardens, FL",venue:"Burns Road Community Center",date:"2026-12-19",time:"11:00:00",source:"City of Palm Beach Gardens · Instagram",desc:"Posted by @cityofpbg.",tags:["Family","Local"]})];
 const r=enrichFlyerEvents(events,freeFeed,{costFromFeed:true});
 assert.equal(r.freed,1);
 assert.equal(events[0].isFree,true);
 assert.ok(events[0].tags.includes("Free"));
 const n=normalize(events[0]);
 assert.equal(n.isFree,true);
 assert.equal(costLabel(n.isFree,["Free"] as any),"Free");
 // A flyer event the reader already priced stays Paid even when the feed says free.
 const priced=[flyer({id:"ig-test-priced",title:"Community Picnic",city:"Palm Beach Gardens, FL",venue:"Burns Road Community Center",date:"2026-12-19",time:"11:00:00",source:"City of Palm Beach Gardens · Instagram",desc:"Tickets $5 at the door.",priceText:"$5",tags:["Family","Paid","Local"]})];
 const r2=enrichFlyerEvents(priced,freeFeed,{costFromFeed:true});
 assert.equal(r2.freed,0);
 assert.equal(priced[0].isFree,undefined);
 assert.ok(priced[0].tags.includes("Paid"));
 assert.ok(!priced[0].tags.includes("Free"));
});

// ---------- Tribe ingest deadline (Codex P2, Dec 13, 2026) ----------
// A stalled monthly page used to cost ~121.5 s (two 60 s tries plus backoff) and could push the
// source past the 300 s ingest limit, losing the whole refresh — including the default feed's
// events, which were already fetched — because runSource only persists after getRaw() returns.
// The monthly pages are now bounded by a shared deadline: paging stops when it is gone, and
// one stalled page can never take more than the time left.
const tribeStub=(calls:{n:number})=>{
 const realFetch=globalThis.fetch;
 globalThis.fetch=((url:string,init?:any)=>{
  calls.n++;
  if(String(url).includes("tribe-bar-date=")){
   // Hangs until the fetch's own timeout signal fires (what fetchRetry passes in).
   return new Promise((_resolve,reject)=>{
    const sig=init?.signal;
    if(sig?.aborted){reject(new DOMException("The operation was aborted.","AbortError"));return}
    sig?.addEventListener("abort",()=>reject(new DOMException("The operation was aborted.","AbortError")),{once:true});
   });
  }
  return Promise.resolve(new Response(BONNET_ICS,{headers:{"content-type":"text/calendar"}}));
 }) as typeof fetch;
 return ()=>{globalThis.fetch=realFetch};
};

// node:test cancels a test whose promise is still pending once the event loop drains
// ("Promise resolution is still pending but the event loop has already resolved").
// A stubbed fetch hanging on AbortSignal.timeout leaves nothing ref'd on the loop —
// that timer is unref'd, so it alone cannot hold the loop open — and the runner cancels
// the test before the timeout fires. That is exactly what CI did (475 pass, 2 cancelled,
// 0 failed) while the same tests passed locally by timing luck. A ref'd interval held
// only for the test's duration keeps the loop alive until the production timeout fires
// and settles the promise; it is cleared in `finally`, so it never leaks into other tests.
const withLoopAlive=async<T>(fn:()=>Promise<T>):Promise<T>=>{
 const keepAlive=setInterval(()=>{},1000);
 try{return await fn()}finally{clearInterval(keepAlive)}
};

test("tribe deadline: a hanging monthly page does not lose the default feed's events",async()=>{
 const calls={n:0};
 const restore=tribeStub(calls);
 try{
  const t0=Date.now();
  const recs=await withLoopAlive(()=>fetchTribeIcsFeed(BONNET_HOUSE_ICS_URL,BONNET_CFG,"2027-03-01","2027-05-31",t0+150));
  const elapsed=Date.now()-t0;
  assert.ok(recs.some(r=>r.title.startsWith("Concerts")),`default feed's Concerts missing: ${recs.map(r=>r.title).join(", ")}`);
  assert.ok(elapsed<5000,`paging took ${elapsed} ms — the deadline did not stop it`);
  assert.ok(calls.n>=2,"expected the default fetch plus at least one monthly attempt");
  assert.ok(calls.n<=3,`expected paging to stop after the deadline, got ${calls.n} fetches`);
 }finally{restore()}
});

test("tribe deadline: an already-expired deadline fetches the default feed only",async()=>{
 const calls={n:0};
 const restore=tribeStub(calls);
 try{
  // Same loop-alive guard as above: the runner cancelled this test at 0 ms on CI once
  // the preceding test was cancelled, so it gets the guard too rather than relying on
  // the file's execution order.
  const recs=await withLoopAlive(()=>fetchTribeIcsFeed(BONNET_HOUSE_ICS_URL,BONNET_CFG,"2027-03-01","2027-05-31",Date.now()-1));
  assert.ok(recs.some(r=>r.title.startsWith("Concerts")));
  assert.equal(calls.n,1,`expected exactly the default fetch, got ${calls.n}`);
 }finally{restore()}
});
