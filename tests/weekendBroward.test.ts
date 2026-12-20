import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createServer} from "node:http";
import {parseIcsText} from "../lib/sources/generic";
import {fetchTextBounded} from "../lib/http";
import {bandFromSummary,matchFeedEvent,streetAddress,enrichWeekendBrowardEvents,WEEKEND_BROWARD_ICS_URL,WEEKEND_BROWARD_CALENDAR_ID} from "../lib/sources/weekendBroward";
import {normalize} from "../lib/ingestion/utils";
import {costLabel} from "../lib/facets";
import type {EventRecord} from "../lib/ingestion/types";

// Fixture: real excerpts from Weekend Broward's public Google Calendar feed
// ("Live Bands in and around Ft. Lauderdale", Dec 2026). The Switch n Whisky block is verbatim
// (real UID); Monster / Groove Street Band carry their verified SUMMARY/DTSTART/DTEND/LOCATION
// (Dec 11 local instances) with placeholder UIDs; the cancelled / out-of-window / summer rows
// are synthetic edge cases.
const ICS=readFileSync(new URL("./fixtures/weekend-broward-dec12.ics",import.meta.url),"utf8");
const CFG={url:WEEKEND_BROWARD_ICS_URL,source:"Weekend Broward · Instagram",idPrefix:"wb-cal",city:"Fort Lauderdale, FL",venue:"Weekend Broward",tz:"America/New_York"};

const flyer=(over:Partial<EventRecord>={}):EventRecord=>({id:"ig-weekendbroward-switch-n-whisky-2026-12-12",title:"Switch n Whisky",city:"Davie, FL",venue:"Cagney's House of Rock",date:"2026-12-12",time:"21:30:00",url:"https://www.instagram.com/p/Dg1NKmhFaIt/",source:"Weekend Broward · Instagram",category:"Arts & Theatre",genre:"Venue Event",desc:"Live music performance.",tags:["Arts & Theatre","Local"],emoji:"🎨",eventType:"event",...over});

test("feed identity: the public .ics URL is the verified Weekend Broward calendar, no key",()=>{
 assert.equal(WEEKEND_BROWARD_CALENDAR_ID,"e35vjj2nkdo0jh6gakuguv5580@group.calendar.google.com");
 assert.equal(WEEKEND_BROWARD_ICS_URL,"https://calendar.google.com/calendar/ical/e35vjj2nkdo0jh6gakuguv5580%40group.calendar.google.com/public/basic.ics");
});

test("parseIcsText reads the real feed: UTC times become Eastern date + time",()=>{
 const feed=parseIcsText(ICS,CFG,"2026-12-11","2026-12-12");
 // 3 in-window events; the cancelled one is skipped and the Dec 13 one is out of the window.
 assert.equal(feed.length,3);
 const sw=feed.find(f=>f.title.startsWith("Switch n Whisky"))!;
 // DTSTART 20261213T023000Z = Dec 12, 9:30 PM EST; DTEND 20261213T045900Z = 11:59 PM EST.
 assert.equal(sw.date,"2026-12-12");
 assert.equal(sw.time,"21:30:00");
 assert.equal(sw.endTime,"23:59:00");
 assert.equal(sw.venue,"Cagney's House of Rock Saloon");
 assert.equal(sw.address,"Cagney's House of Rock Saloon, 5981 S University Dr, Davie, FL 33328");
 // A 02:00Z start is the PREVIOUS evening in Eastern time, not the UTC date.
 const monster=feed.find(f=>f.title.startsWith("Monster"))!;
 assert.equal(monster.date,"2026-12-11");
 assert.equal(monster.time,"21:00:00");
});

test("parseIcsText converts summer UTC times to EDT, not EST",()=>{
 const feed=parseIcsText(ICS,CFG,"2026-07-04","2026-07-04");
 const s=feed.find(f=>f.title.startsWith("Summer Band"))!;
 assert.equal(s.date,"2026-07-04");
 assert.equal(s.time,"14:00:00");   // 18:00Z in July is 2 PM EDT (UTC-4)
 assert.equal(s.endTime,"16:00:00");
});

test("bandFromSummary takes the band before ' at '",()=>{
 assert.equal(bandFromSummary("Switch n Whisky at Cagney's House of Rock in Davie"),"Switch n Whisky");
 assert.equal(bandFromSummary("Groove Street Band at JD's Lounge and Bar in Coral Springs"),"Groove Street Band");
});

test("matchFeedEvent matches band + venue + local date, and nothing else",()=>{
 const feed=parseIcsText(ICS,CFG,"2026-12-11","2026-12-12");
 const hit=matchFeedEvent(feed,flyer());
 assert.ok(hit&&hit.title.startsWith("Switch n Whisky"));
 assert.equal(matchFeedEvent(feed,flyer({title:"Some Other Band"})),undefined);
 assert.equal(matchFeedEvent(feed,flyer({date:"2026-12-13"})),undefined);
 assert.equal(matchFeedEvent(feed,flyer({venue:"Some Other Bar"})),undefined);
 // "Cagney's House of Rock" (flyer) vs "Cagney's House of Rock Saloon" (feed) is a match.
 assert.ok(matchFeedEvent(feed,flyer({venue:"Cagney's House of Rock Saloon"})));
});

test("streetAddress keeps only the street part; a bare venue name yields nothing",()=>{
 const feed=parseIcsText(ICS,CFG,"2026-12-11","2026-12-12");
 const sw=feed.find(f=>f.title.startsWith("Switch n Whisky"))!;
 assert.equal(streetAddress(sw),"5981 S University Dr, Davie, FL 33328");
 const monster=feed.find(f=>f.title.startsWith("Monster"))!;
 assert.equal(streetAddress(monster),undefined);   // LOCATION is only the venue name
});

test("enrichment fixes the proof case: Free, 11:59 PM end, street address",()=>{
 const feed=parseIcsText(ICS,CFG,"2026-12-12","2026-12-12");
 const events=[flyer()];
 const r=enrichWeekendBrowardEvents(events,feed);
 assert.equal(r.matched,1);
 assert.deepEqual(r.unmatched,[]);
 assert.equal(r.freed,1);
 const e=events[0];
 assert.equal(e.endTime,"23:59:00");
 assert.equal(e.address,"5981 S University Dr, Davie, FL 33328");
 assert.equal(e.isFree,true);
 assert.ok(e.tags.includes("Free"));
 // What the store and the card then do with it: normalize keeps it free, the overlay says Free.
 const n=normalize(e);
 assert.equal(n.isFree,true);
 assert.ok(n.tags.includes("Free"));
 assert.equal(costLabel(n.isFree,["Free"] as any),"Free");
});

test("enrichment never overwrites a flyer-sourced field",()=>{
 const feed=parseIcsText(ICS,CFG,"2026-12-12","2026-12-12");
 const events=[flyer({endTime:"22:00:00",address:"1 Kept St, Davie, FL 33328"})];
 enrichWeekendBrowardEvents(events,feed);
 assert.equal(events[0].endTime,"22:00:00");
 assert.equal(events[0].address,"1 Kept St, Davie, FL 33328");
});

test("a priced event stays Paid: the flyer's $ marker wins over the free rule",()=>{
 const feed=parseIcsText(ICS,CFG,"2026-12-12","2026-12-12");
 // Rogue Theory: the flyer line carries "$5"; the reader states the price and marks it paid.
 const rogue:EventRecord={...flyer({id:"ig-weekendbroward-rogue-theory-2026-12-12",title:"Rogue Theory",venue:"Fishtales on 33rd",time:"20:00:00"}),priceText:"$5",tags:["Arts & Theatre","Paid","Local"]};
 const events=[rogue];
 const r=enrichWeekendBrowardEvents(events,feed);
 assert.equal(r.freed,0);
 assert.equal(events[0].isFree,undefined);
 assert.ok(!events[0].tags.includes("Free"));
 assert.ok(events[0].tags.includes("Paid"));
 assert.ok(r.unmatched.some(u=>u.startsWith("Rogue Theory")));   // not in the feed fixture: reported, not dropped
});

test("an event the feed misses keeps its flyer data (and still gets the free rule)",()=>{
 const feed=parseIcsText(ICS,CFG,"2026-12-12","2026-12-12");
 const events=[flyer({title:"Feedless Band",venue:"Nowhere Bar"})];
 const before=events.length;
 const r=enrichWeekendBrowardEvents(events,feed);
 assert.equal(events.length,before);   // the feed never removes an event
 assert.equal(r.matched,0);
 assert.equal(r.unmatched.length,1);
 assert.equal(events[0].endTime,undefined);
 assert.equal(events[0].address,undefined);
 assert.equal(events[0].isFree,true);   // no "$" on its flyer line: free entry per the site rule
});

test("fetchTextBounded enforces the size cap and retries a 429",async()=>{
 const big="x".repeat(2000);
 const server=createServer((req,res)=>{
  if(req.url==="/big"){res.writeHead(200,{"content-length":String(big.length)});res.end(big);return}
  if(req.url==="/flaky"){if(!(server as any)._hit){(server as any)._hit=true;res.writeHead(429);res.end();return}res.writeHead(200,{"content-length":"2"});res.end("ok");return}
  res.writeHead(200,{"content-length":"5"});res.end("small");
 });
 await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
 const port=(server.address() as any).port;
 try{
  assert.equal(await fetchTextBounded(`http://127.0.0.1:${port}/small`,{maxBytes:1024}),"small");
  await assert.rejects(fetchTextBounded(`http://127.0.0.1:${port}/big`,{maxBytes:1024}),/too large/);
  assert.equal(await fetchTextBounded(`http://127.0.0.1:${port}/flaky`,{maxBytes:1024}),"ok");
 }finally{server.close()}
});
