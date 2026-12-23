import {test} from "node:test";
import assert from "node:assert/strict";
import {db} from "../lib/db";
import {expired} from "../lib/copies";
import {parseId,isAllDay,fmtDate,fmtTime,timeRange,calendarTimes,whereText,directionsUrl,mapEmbedUrl,loadEvent} from "../lib/event-detail";

// The event page's rendering helpers: ids, dates, times, places, calendar links.
const ev=(o:any={})=>({id:1,title:"Boo Bash",description:"Fun night.",start:new Date("2026-10-31T22:00:00Z"),end:new Date("2026-10-31T23:30:00Z"),city:"Hollywood, FL",venue:"ArtsPark",address:"1301 N Young Circle",source:"City Calendar",tz:"America/New_York",lat:null,lng:null,...o} as any);

test("parseId accepts only db-<positive integer>",()=>{
 assert.equal(parseId("db-123"),123);
 assert.equal(parseId("db-0"),null);
 assert.equal(parseId("db-abc"),null);
 assert.equal(parseId("db-12.5"),null);
 assert.equal(parseId("event"),null);
 assert.equal(parseId("%64%62%2d%34%35"),45);
});

test("midnight in the event's zone is all day; an evening is not",()=>{
 assert.equal(isAllDay(new Date("2026-10-31T04:00:00Z"),"America/New_York"),true);
 assert.equal(isAllDay(new Date("2026-10-31T22:00:00Z"),"America/New_York"),false);
});

test("dates and times render in the event's zone",()=>{
 assert.equal(fmtDate(new Date("2026-10-31T22:00:00Z")),"Saturday, October 31");
 assert.equal(fmtTime(new Date("2026-10-31T22:00:00Z")),"6:00 PM");
});

test("timeRange drops an end that is not after the start, or absurdly far away",()=>{
 assert.equal(timeRange(ev({start:new Date("2026-10-31T04:00:00Z"),end:null})),"All day");
 assert.equal(timeRange(ev()),"6:00 PM – 7:30 PM");
 assert.equal(timeRange(ev({end:new Date("2026-10-31T21:00:00Z")})),"6:00 PM");
 assert.equal(timeRange(ev({end:new Date("2026-11-01T15:00:00Z")})),"6:00 PM");
});

test("calendarTimes: all-day uses dates, timed defaults to one hour",()=>{
 assert.deepEqual(calendarTimes(ev({start:new Date("2026-10-31T04:00:00Z"),end:null})),{allDay:true,start:"20261031",end:"20261101"});
 assert.deepEqual(calendarTimes(ev({end:null})),{allDay:false,start:"20261031T220000Z",end:"20261031T230000Z"});
 assert.deepEqual(calendarTimes(ev()),{allDay:false,start:"20261031T220000Z",end:"20261031T233000Z"});
});

test("whereText prefers the address when it already names the place",()=>{
 assert.equal(whereText(ev()),"ArtsPark, 1301 N Young Circle");
 assert.equal(whereText(ev({address:"ArtsPark, 1301 N Young Circle"})),"ArtsPark, 1301 N Young Circle, Hollywood, FL");
 assert.equal(whereText(ev({venue:null})),"1301 N Young Circle");
 assert.equal(whereText(ev({venue:null,address:null})),"Hollywood, FL");
});

test("directions and the map use the place when known, coordinates when not, nothing when neither",()=>{
 assert.equal(directionsUrl(ev()),"https://www.google.com/maps/dir/?api=1&destination=ArtsPark%2C%201301%20N%20Young%20Circle");
 assert.equal(directionsUrl(ev({venue:null,address:null,lat:26.01,lng:-80.15})),"https://www.google.com/maps/dir/?api=1&destination=26.01%2C-80.15");
 assert.equal(mapEmbedUrl(ev({venue:null,address:null,lat:26.01,lng:-80.15})),"https://maps.google.com/maps?q=26.01%2C-80.15&z=15&output=embed");
 assert.equal(mapEmbedUrl(ev({venue:null,address:null,city:""})),null);
});

// An Instagram CDN link is signed: the oe value is its expiry (hex seconds). Once past, the URL
// is dead — and link-preview scrapers don't run the hero's client-side fallback, so a dead URL in
// openGraph/JSON-LD means no preview image on a shared link.
const ig=(oe:string)=>`https://scontent.cdninstagram.com/v/t51.29350-15/12345.jpg?stp=dst-jpg&oe=${oe}`;
const hex=(ms:number)=>Math.floor(ms/1000).toString(16).padStart(8,"0");

test("expired: a past oe is expired, a future oe is not, other URLs never are",()=>{
 assert.equal(expired(ig("60000000")),true); // 2021-01-14
 assert.equal(expired(ig(hex(Date.now()+3600e3))),false);
 assert.equal(expired(ig(hex(Date.now()-1000))),true);
 assert.equal(expired("https://scontent.cdninstagram.com/v/t51.29350-15/12345.jpg"),false); // no oe
 assert.equal(expired(`https://example.com/photo.jpg?oe=60000000`),false); // oe, but not a Meta CDN
 assert.equal(expired(`https://scontent.fbcdn.net/v/t51.12345.jpg?oe=${hex(Date.now()+3600e3)}`),false);
});

test("loadEvent never returns an expired Instagram image (openGraph/JSON-LD would carry a dead URL)",async()=>{
 const orig=(db as any).query;
 const row={id:7,title:"Boo Bash",description:"A fun night.",start_at:"2026-10-31T22:00:00.000Z",end_at:null,city:"Hollywood, FL",
  image_url:ig("60000000"),official_url:"https://example.com/boo",price_text:null,is_free:true,category:"Local",tags:[],
  age_min:null,age_max:null,registration_url:null,registration_text:null,recurrence:null,timezone:"America/New_York",
  good_to_know:null,source_id:1,source:"City Calendar",source_page:null,venue_id:null,venue:"ArtsPark",
  address:"1301 N Young Circle",latitude:null,longitude:null,status:"active"};
 (db as any).query=async(sql:string)=>{
  if(typeof sql==="string"&&sql.includes("from events e join sources"))return{rows:[row]};
  return{rows:[]};
 };
 try{
  const e=await loadEvent("db-7");
  assert.ok(e);
  assert.equal(e!.image,null);
 }finally{(db as any).query=orig}
});

// The detail page must make the same Free/Paid call the list route makes when it merges
// copies: db-3981018's own row says not-free while its card says Free from another copy
// of the same concert, so the page showed no Free badge and no Cost line at all.
// (Distinct dates per test: the day scan is cached per day, like the real cache.)
const symphonyRow=(o:any={})=>({id:3981018,title:"Symphony in the Park: Holiday Favorites",description:"Enjoy a holiday concert al fresco. NEW LOCATION",
 start_at:"2026-12-12T22:00:00.000Z",end_at:null,city:"Weston, FL",image_url:null,
 official_url:"https://www.westonfl.org/Home/Components/Calendar/Event/3764/20?curm=12&cury=2026",
 price_text:null,is_free:false,category:"Family",tags:["Family","Arts & Theatre","Local","Outdoor"],
 age_min:null,age_max:null,registration_url:null,registration_text:null,recurrence:null,timezone:"America/New_York",
 good_to_know:null,source_id:1,source:"City of Weston",source_page:null,venue_id:237,venue:"Weston Regional Park",
 address:"",latitude:26.1046134,longitude:-80.4212014,status:"active",...o});
const symphonyCopy=(o:any={})=>({id:3981019,title:"Symphony in the Park: Holiday Favorites",description:"Enjoy a holiday concert al fresco. NEW LOCATION",
 good_to_know:null,image_url:null,city:"Weston, FL",age_min:null,age_max:null,start_at:"2026-12-12T22:00:00.000Z",end_at:null,
 is_free:true,price_text:null,tags:["Family","Arts & Theatre","Local","Outdoor"],source:"City of Weston",
 venue:"Weston Regional Park",address:"",lat:26.1046134,lng:-80.4212014,...o});
async function loadSymphony(day:string,row:any,copies:any[]){
 const orig=(db as any).query;
 (db as any).query=async(sql:string,params?:any[])=>{
  // The day scan's SQL also contains "from events e join sources": match it first.
  if(typeof sql==="string"&&sql.includes("local_date=$1::date"))return{rows:params?.[0]===day?copies:[]};
  if(typeof sql==="string"&&sql.includes("from events e join sources"))return{rows:[row]};
  return{rows:[]};
 };
 try{return await loadEvent(`db-${row.id}`)}finally{(db as any).query=orig}
}

test("loadEvent borrows Free from another copy of the same event (db-3981018)",async()=>{
 const e=await loadSymphony("2026-12-12",symphonyRow(),[symphonyCopy()]);
 assert.ok(e);
 assert.equal(e!.isFree,true);
 assert.equal(e!.priceText,null);
});

test("loadEvent: a priced copy makes the page Paid, never Free",async()=>{
 const row=symphonyRow({id:3981020,start_at:"2026-12-13T22:00:00.000Z",is_free:true});
 const copy=symphonyCopy({id:3981021,start_at:"2026-12-13T22:00:00.000Z",is_free:false,price_text:"$5",tags:["Paid"]});
 const e=await loadSymphony("2026-12-13",row,[copy]);
 assert.ok(e);
 assert.equal(e!.isFree,false);
 assert.equal(e!.priceText,"$5");
});

test("loadEvent: with no copies the row's own cost flag stands",async()=>{
 const e=await loadSymphony("2026-12-14",symphonyRow({id:3981022,start_at:"2026-12-14T22:00:00.000Z"}),[]);
 assert.ok(e);
 assert.equal(e!.isFree,false);
 assert.equal(e!.priceText,null);
});

// A cancellation notice (#103) is never published, but its row stays — marked stale —
// as the audit trail. The feed and search already skip non-active rows; the direct page
// must too: db-10260077 ("No Mid-Week Services TONIGHT", Plantation Baptist) went stale
// yet its page kept rendering, because loadEvent loaded by id with no status filter.
const staleRow=(o:any={})=>({id:10260077,title:"No Mid-Week Services TONIGHT",description:"No Mid-Week Services tonight.",
 start_at:"2026-12-23T19:00:00.000Z",end_at:null,city:"Plantation, FL",image_url:null,
 official_url:"https://www.plantationbaptist.org/events/244192736",
 price_text:null,is_free:true,free_assumed:false,category:"Local",tags:[],
 age_min:null,age_max:null,registration_url:null,registration_text:null,recurrence:null,timezone:"America/New_York",
 good_to_know:null,source_id:1,source:"Plantation Baptist Church",source_page:null,venue_id:null,venue:"Plantation Baptist Church",
 address:"",latitude:null,longitude:null,status:"stale",...o});
async function loadRow(row:any){
 const orig=(db as any).query;
 (db as any).query=async(sql:string)=>{
  // The day scan's SQL also contains "from events e join sources": match it first.
  if(typeof sql==="string"&&sql.includes("local_date=$1::date"))return{rows:[]};
  if(typeof sql==="string"&&sql.includes("from events e join sources"))return{rows:[row]};
  return{rows:[]};
 };
 try{return await loadEvent(`db-${row.id}`)}finally{(db as any).query=orig}
}

test("loadEvent: a stale cancellation notice has no public page, even by direct link (db-10260077)",async()=>{
 assert.equal(await loadRow(staleRow()),null);
 // The rule is general, not the title: any non-active row 404s.
 assert.equal(await loadRow(staleRow({id:10260078,title:"Christmas Lights",status:"stale"})),null);
 assert.equal(await loadRow(staleRow({id:10260079,title:"Christmas Lights",status:"quarantine"})),null);
});

test("loadEvent: an active row still loads (the status check must not hide live events)",async()=>{
 const e=await loadRow(staleRow({status:"active"}));
 assert.ok(e);
 assert.equal(e!.id,10260077);
 assert.equal(e!.title,"No Mid-Week Services TONIGHT");
});
