import {test} from "node:test";
import assert from "node:assert/strict";
import {costFromPage,priceFromText} from "../lib/ingestion/utils";
import {parseTimeRange} from "../lib/sources/opencities";
import {detailFacts,enrichWebpageDetails,eventDetailLinks,fetchWebpage,pageText} from "../lib/sources/webpage";
import type {EventRecord} from "../lib/ingestion/types";

// Fix A (Dec 2026): a webpage list page states the start; the price and the end of
// the time range live on the event's own page. Christmas Lights in the Acres was
// live with only "6:00 PM": its page states "Admission: $10 per vehicle" and
// "Hours: 6:00 PM to 10:00 PM" in plain text — no OCR, the detail page is the source.

// A trimmed copy of the real Plantation Baptist detail page's visible text
// (https://www.plantationbaptist.org/events/244192736, read Dec 22, 2026).
const CHRISTMAS_LIGHTS_DETAIL_TEXT=`Christmas Lights in The Acres
About this event
Christmas Lights in the Acres | Over 1 Million Lights in Plantation, FL
Join us for the sights and sounds of the season!
Park and walk through more than one million twinkling lights synchronized to your favorite Christmas songs. A perfect holiday outing for families, friends, and date nights in Broward County.
Admission: $10 per vehicle. Download the Christmas Lights in the Acres app to get your QR Coded ticket.
Hours: 6:00 PM to 10:00 PM, weather permitting
Tuesday, December 22, 2026 from 6:00pm to 10:00pm`;

test("priceFromText picks up per-vehicle prices",()=>{
 assert.equal(priceFromText("Admission: $10 per vehicle"),"Admission: $10 per vehicle");
 assert.equal(priceFromText("$10 per vehicle"),"$10 per vehicle");
 assert.equal(priceFromText("$10/vehicle"),"$10/vehicle");
 assert.equal(priceFromText("Tickets $10 per car"),"Tickets $10 per car");
 // Unchanged: a parking or donation charge is not the event's price.
 assert.equal(priceFromText("$5 parking"),undefined);
 assert.equal(priceFromText("$10 donation"),undefined);
 // Unchanged: the priced segments the reader missed before still come through.
 assert.equal(priceFromText("$24 adults (12+), $17 children (3-11)"),"$24 adults (12+), $17 children (3-11)");
});

test("costFromPage picks up a per-vehicle line without a label",()=>{
 // A leading label is stripped by design ("Tickets $10…" → "$10…"); the new
 // part is the unlabelled fallback now recognising "per vehicle".
 assert.equal(costFromPage(`<html><body><p>Tickets $10 per vehicle</p></body></html>`),"$10 per vehicle");
 assert.equal(costFromPage(`<html><body><p>Drive through for $10 per vehicle</p></body></html>`),"Drive through for $10 per vehicle");
 assert.equal(costFromPage(`<html><body><p>Admission: $10 per vehicle</p></body></html>`),"$10 per vehicle");
});

test("parseTimeRange reads ranges joined by 'to' as well as a dash",()=>{
 assert.deepEqual(parseTimeRange("6pm - 10pm"),{start:"18:00:00",end:"22:00:00"});
 assert.deepEqual(parseTimeRange("6:00 PM – 10:00 PM"),{start:"18:00:00",end:"22:00:00"});
 assert.deepEqual(parseTimeRange("Hours: 6:00 PM to 10:00 PM, weather permitting"),{start:"18:00:00",end:"22:00:00"});
 assert.deepEqual(parseTimeRange("from 6:00pm to 10:00pm"),{start:"18:00:00",end:"22:00:00"});
 assert.equal(parseTimeRange("Doors open at 6:00 PM"),null);
});

test("detailFacts: the Christmas Lights case extracts end 10 PM and $10/vehicle",()=>{
 const f=detailFacts(CHRISTMAS_LIGHTS_DETAIL_TEXT,"", "18:00:00");
 assert.equal(f.end,"22:00:00");
 assert.equal(f.price,"Admission: $10 per vehicle");
});

test("detailFacts: an end is trusted only when the range starts when the event starts",()=>{
 // A "9 AM - 5 PM" in the text is opening hours, not the event (same guard as govaccess).
 const f=detailFacts("Open 9:00 AM - 5:00 PM daily.\nAdmission: $10 per vehicle.","", "18:00:00");
 assert.equal(f.end,undefined);
 assert.equal(f.price,"Admission: $10 per vehicle");
 // No start to check against: no end comes back at all.
 assert.equal(detailFacts(CHRISTMAS_LIGHTS_DETAIL_TEXT,"","").end,undefined);
});

test("eventDetailLinks maps each card title to its own page",()=>{
 const html=`<html><body><ul>
  <li><a href="/events/244192736"><h3>Christmas Lights in The Acres</h3><span>→</span><p>6:00 PM</p></a></li>
  <li><a href="/events/241817661"><h3>Christmas Eve Candlelight Service</h3><p>5:00 PM</p></a></li>
  <li><a href="/events">All events</a></li>
 </ul></body></html>`;
 const links=eventDetailLinks(html,"https://www.plantationbaptist.org/events");
 assert.equal(links.get("christmas-lights-in-the-acres"),"https://www.plantationbaptist.org/events/244192736");
 assert.equal(links.get("christmas-eve-candlelight-service"),"https://www.plantationbaptist.org/events/241817661");
 assert.equal(links.size,2);
});

const rec=(over:Partial<EventRecord>={}):EventRecord=>({id:"x",title:"Christmas Lights in The Acres",city:"Plantation, FL",
 venue:"Plantation Baptist Church",date:"2026-12-22",time:"18:00:00",url:"https://www.plantationbaptist.org/events",
 category:"Local",genre:"Venue Event",desc:"Lights.",tags:["Local"],emoji:"📍",source:"Plantation Baptist Church",eventType:"event",...over});

test("enrichWebpageDetails fills a missing end and price from the event page",async()=>{
 const realFetch=globalThis.fetch;
 globalThis.fetch=(async(url:string)=>({ok:true,status:200,text:async()=>`<html><body><p>${CHRISTMAS_LIGHTS_DETAIL_TEXT.replace(/\n/g,"</p><p>")}</p></body></html>`})) as any;
 try{
  const links=new Map([["christmas-lights-in-the-acres","https://www.plantationbaptist.org/events/244192736"]]);
  const out=await enrichWebpageDetails([rec()],links);
  assert.equal(out[0].endTime,"22:00:00");
  assert.equal(out[0].priceText,"Admission: $10 per vehicle");
 }finally{globalThis.fetch=realFetch}
});

test("enrichWebpageDetails never overwrites what the reader already found, and never fails the source",async()=>{
 const realFetch=globalThis.fetch;
 let calls=0;
 globalThis.fetch=(async()=>{calls++;return{ok:false,status:500,text:async()=>""}}) as any;
 try{
  const links=new Map([["christmas-lights-in-the-acres","https://www.plantationbaptist.org/events/244192736"]]);
  // Reader values win even when the detail page would say otherwise.
  const withEnd=await enrichWebpageDetails([rec({endTime:"19:00:00",priceText:"$5"})],links);
  assert.equal(withEnd[0].endTime,"19:00:00");
  assert.equal(withEnd[0].priceText,"$5");
  // A detail page that can't be read leaves the record as it was — no throw.
  const out=await enrichWebpageDetails([rec()],links);
  assert.equal(out[0].endTime,undefined);
  assert.equal(out[0].priceText,undefined);
  assert.equal(calls,1); // only the record missing both fields was fetched
 }finally{globalThis.fetch=realFetch}
});

test("fetchWebpage wires the reader price and the detail-page price (no AI keys: caption reading)",async()=>{
 delete process.env.GEMINI_API_KEY;delete process.env.ANTHROPIC_API_KEY;
 const realFetch=globalThis.fetch;
 // The list page states one event with a start only; its card links to the detail page.
 const listHtml=`<html><head></head><body>
  <a href="/events/244192736"><h3>Christmas Lights in The Acres</h3><p>December 27, 2026</p><p>6:00 PM - 7:00 PM</p></a>
  <p>Join us for gatherings, classes, and special moments in the church family.</p>
 </body></html>`;
 const detailHtml=`<html><body><p>${CHRISTMAS_LIGHTS_DETAIL_TEXT.replace(/\n/g,"</p><p>")}</p></body></html>`;
 globalThis.fetch=(async(url:string)=>{
  const u=String(url);
  if(u==="https://www.plantationbaptist.org/events")return{ok:true,status:200,text:async()=>listHtml} as any;
  if(u==="https://www.plantationbaptist.org/events/244192736")return{ok:true,status:200,text:async()=>detailHtml} as any;
  return{ok:false,status:404,text:async()=>""} as any;
 }) as any;
 try{
  const out=await fetchWebpage({url:"https://www.plantationbaptist.org/events",source:"Plantation Baptist Church",
   idPrefix:"plantationbaptistchurch",city:"Plantation, FL",venue:"Plantation Baptist Church",
   address:"11700 NW 28th Ct, Plantation, FL 33323"},"2026-01-01","2028-12-31");
  assert.equal(out.length,1);
  assert.equal(out[0].title,"Christmas Lights in The Acres");
  // The reader's own end (7 PM, from the list text) wins over the detail page's 10 PM.
  assert.equal(out[0].time,"18:00:00");
  assert.equal(out[0].endTime,"19:00:00");
  // The price lives only on the detail page — it still lands on the record.
  assert.equal(out[0].priceText,"Admission: $10 per vehicle");
 }finally{globalThis.fetch=realFetch}
});

test("pageText of the real detail page carries the price and the hours",()=>{
 // Guard for the premise itself: if the church ever moves the price/hours into an
 // image or a script-only payload, this test — not a live listing — should fail first.
 assert.match(pageText(`<html><body><p>${CHRISTMAS_LIGHTS_DETAIL_TEXT.replace(/\n/g,"</p><p>")}</p></body></html>`),/Admission: \$10 per vehicle/);
});

// Fix A follow-up (Dec 2026): the real Plantation Baptist cards carry a date
// badge ("Wed 23 Dec") BEFORE the <h3> title inside the anchor, so the old
// first-text-line title was the weekday — every card keyed "wed"/"sat"/"sun"
// and enrichment never matched a title. Trimmed copy of the real SSR card
// markup (https://www.plantationbaptist.org/events, read Dec 23, 2026), classes
// trimmed; the badge-before-heading order is the part that matters.
const REAL_CARD_HTML=`<html><body><ul>
 <li><div><a href="/events/244192122" class="group"><div><span>Wed</span><span>23</span><span>Dec</span></div><div><div><h3>Christmas Lights in The Acres</h3><span>→</span></div><p>6:00 PM</p></div></a></div></li>
 <li><div><a href="/events/241817661" class="group"><div><span>Wed</span><span>23</span><span>Dec</span></div><div><div><h3>Christmas Eve Candlelight Service</h3><span>→</span></div><p>5:00 PM</p></div></a></div></li>
 <li aria-hidden="true"><div><a href="/events/244192122" class="group"><div><span>Wed</span><span>23</span><span>Dec</span></div><div><div><h3>Christmas Lights in The Acres</h3><span>→</span></div><p>6:00 PM</p></div></a></div></li>
</ul></body></html>`;

// The same page's Next.js RSC payload, carrying the list as JSON — the quotes
// are backslash-escaped in the raw HTML exactly as served.
const PAYLOAD_JSON=`{"events":[{"id":"244192122","title":"Christmas Lights in The Acres","start":"2026-12-23T23:00:00Z","end":"2026-12-24T03:00:00Z"},{"id":"241817661","title":"Christmas Eve Candlelight Service","start":"2026-12-24T00:00:00Z"}]}`;
const RSC_ONLY_HTML=`<html><body><script>self.__next_f.push([1,"1e:${PAYLOAD_JSON.replace(/"/g,'\\"')}"])</script></body></html>`;

test("eventDetailLinks reads the real card's heading, not its date badge",()=>{
 const links=eventDetailLinks(REAL_CARD_HTML,"https://www.plantationbaptist.org/events");
 assert.equal(links.get("christmas-lights-in-the-acres"),"https://www.plantationbaptist.org/events/244192122");
 assert.equal(links.get("christmas-eve-candlelight-service"),"https://www.plantationbaptist.org/events/241817661");
 assert.equal(links.has("wed"),false);
 assert.equal(links.size,2); // the aria-hidden duplicate adds nothing
});

test("eventDetailLinks finds the list in the Next.js RSC payload when there are no card anchors",()=>{
 const links=eventDetailLinks(RSC_ONLY_HTML,"https://www.plantationbaptist.org/events");
 assert.equal(links.get("christmas-lights-in-the-acres"),"https://www.plantationbaptist.org/events/244192122");
 assert.equal(links.get("christmas-eve-candlelight-service"),"https://www.plantationbaptist.org/events/241817661");
 assert.equal(links.size,2);
});

test("eventDetailLinks prefers a card anchor over the payload link for the same title",()=>{
 const html=`<html><body><a href="/events/111111111"><h3>Christmas Lights in The Acres</h3></a><script>self.__next_f.push([1,"1e:${PAYLOAD_JSON.replace(/"/g,'\\"')}"])</script></body></html>`;
 const links=eventDetailLinks(html,"https://www.plantationbaptist.org/events");
 assert.equal(links.get("christmas-lights-in-the-acres"),"https://www.plantationbaptist.org/events/111111111");
});

test("eventDetailLinks ignores the payload on a non-events page",()=>{
 const links=eventDetailLinks(RSC_ONLY_HTML,"https://www.example.org/news");
 assert.equal(links.size,0);
});

test("enrichWebpageDetails fills end and price through the link the real card structure resolves",async()=>{
 const realFetch=globalThis.fetch;
 const detailHtml=`<html><body><p>${CHRISTMAS_LIGHTS_DETAIL_TEXT.replace(/\n/g,"</p><p>")}</p></body></html>`;
 globalThis.fetch=(async()=>({ok:true,status:200,text:async()=>detailHtml})) as any;
 try{
  // The links come from the real card markup, not a hand-built map: this is
  // the chain that was broken — the old code keyed this card "wed".
  const links=eventDetailLinks(REAL_CARD_HTML,"https://www.plantationbaptist.org/events");
  const out=await enrichWebpageDetails([rec()],links);
  assert.equal(out[0].endTime,"22:00:00");
  assert.equal(out[0].priceText,"Admission: $10 per vehicle");
 }finally{globalThis.fetch=realFetch}
});
