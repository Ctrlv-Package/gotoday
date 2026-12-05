import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "fs";
import {discoveryRejection} from "../lib/ingestion/utils";
import {sourceEnd} from "../lib/ingestion/horizon";
import {parseCascade} from "../lib/sources/cascadeCalendar";
const ev=(title:string)=>({id:"x",title,date:"2026-12-06",time:"",city:"Weston, FL",venue:"",desc:"",tags:[],source:"City of Weston"} as any);

test("event names with a government word aren't meetings", () => {
  for(const t of ["The Commission Cup 1-Mile Health Walk","Council on Aging Health Fair","Board Game Night","Commissioner's Cup Golf Tournament"])
    assert.equal(discoveryRejection(ev(t)),null,t);
  for(const t of ["City Commission Meeting","Special Magistrate Hearing","Planning and Zoning Board","Budget Workshop","Planning Board Meeting - Fair Housing"])
    assert.equal(discoveryRejection(ev(t)),"meeting",t);
});

test("city calendars are read 90 days ahead, other sources 30", () => {
  assert.equal(sourceEnd({name:"City of Weston",platform:"govaccess"},"2027-01-01"),"2027-03-02");
  assert.equal(sourceEnd({name:"Town of Davie",platform:"civicplus"},"2027-01-01"),"2027-03-02");
  assert.equal(sourceEnd({name:"Broward College",platform:"cascade"},"2027-01-01"),"2027-03-02");
  assert.equal(sourceEnd({name:"City of Weston · Instagram",platform:"instagram"},"2027-01-01"),"2027-01-01");
  assert.equal(sourceEnd({name:"Ticketmaster",platform:"ticketmaster"},"2027-01-01"),"2027-01-01");
  assert.equal(sourceEnd({name:"Broward County Library",platform:"communico"},"2027-01-01"),"2027-01-01");
});

test("college calendar keeps public performances, drops info sessions, procurement and ceremonies", () => {
  const j=JSON.parse(readFileSync(new URL("./fixtures/broward-college.json",import.meta.url),"utf8"));
  const r=parseCascade(j,{url:"x",source:"Broward College",idPrefix:"bc",city:"Davie, FL",venue:"Broward College",places:{"Central Campus":"Davie, FL|3501 SW Davie Rd, Davie, FL 33314"},rooms:["Bailey Hall","Buehler Planetarium"]},"2026-01-01","2028-01-01");
  const t=r.map(e=>e.title);
  assert.ok(t.includes("The Nutcracker Unleashed"));assert.ok(t.includes("Fall Jazz Concert"));
  assert.ok(!t.some(x=>/Information Session|Pinning|Commencement|RFP|ITN/.test(x)),t.join(", "));
  const n=r.find(e=>e.title==="The Nutcracker Unleashed")!;
  assert.equal(n.venue,"Bailey Hall");assert.equal(n.date,"2026-12-13");assert.equal(n.time,"17:00:00");assert.equal(n.city,"Davie, FL");
  const p=r.find(e=>e.venue==="Buehler Planetarium");if(p)assert.equal(p.category,"Family");
});

test("event pages name the real place behind a city's placeholder venue", async () => {
  const {microPlace,microDescription,placeholderVenue}=await import("../lib/sources/pageCost");
  const h=`<li><span class="detail-list-label">Location: </span><span class="detail-list-value"><span itemprop="location" itemscope=""><span itemprop="name">Cypress Bay High School </span><br><a href="#"><span itemprop="address" itemscope=""><span itemprop="street-address">18600 Vista Park Boulevard</span><br><span itemprop="locality">Weston</span>, <span itemprop="region">Florida</span> 33332</span></a></span></span></li>
  <div class="detail-content"><span itemprop="description"><p>The Rotary Club of Weston's Annual Run for Tomorrow events have generated well over $2 million.</p></span></div>`;
  assert.deepEqual(microPlace(h),{venue:"Cypress Bay High School",address:"18600 Vista Park Boulevard, Weston, Florida 33332"});
  assert.match(microDescription(h)||"",/Run for Tomorrow/);
  assert.equal(placeholderVenue({venue:"City of Weston",source:"City of Weston"}),true);
  assert.equal(placeholderVenue({venue:"Weston Regional Park",source:"City of Weston"}),false);
  assert.equal(placeholderVenue({venue:"City of Weston",source:"City of Weston",address:"20200 Saddle Club Rd"}),false);
});

test("Dec 5 review: notices, fees, thumbnails, settings", async () => {
  const {facetsFor,settingFor}=await import("../lib/facets");
  const {isGenericPicture}=await import("../lib/pictures");
  const {cleanTitle}=await import("../lib/ingestion/utils");
  for(const t of ["King Tides","High Tide Alert","’s Program Theme: Holiday Magic","Children's Program Theme: Holiday Magic"])assert.equal(discoveryRejection(ev(t)),"announcement",t);
  const bingo={title:"Bingo for Books",desc:"Have a great time playing Bingo while supporting library programming. This fundraising event requires a $5 entry fee.",isFree:true,tags:["Free","Library"],source:"Broward County Library",venue:"Hallandale Beach Branch",date:"2026-12-05"} as any;
  assert.ok(!facetsFor(bingo).includes("Free"));
  assert.ok(facetsFor({...bingo,desc:"All ages welcome! Bingo with books as prizes."}).includes("Free"));
  assert.equal(isGenericPicture("https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTggCvF"),true);
  assert.equal(settingFor({title:"Moca @ the Library - Middleschool",venue:"835 NE 132 Street",source:"City of North Miami"}),"Indoor");
  assert.equal(settingFor({title:"Holiday Market",venue:"Las Olas Boulevard",source:"x"}),"Outdoor");
  assert.equal(cleanTitle("Library Outreach Event: Tides and Tidings: Holiday by the Bay"),"Tides and Tidings: Holiday by the Bay");
});

test("indoor/outdoor: branch names, addresses, buildings, write-ups", async () => {
  const {settingFor}=await import("../lib/facets");
  const s=(title:string,venue:string,source:string,desc="")=>settingFor({title,venue,source,desc});
  assert.equal(s("Stories Together","Roland Park","Enoch Pratt Free Library"),"Indoor");
  assert.equal(s("The Polar Express: Interactive Storytime @ Duke Park","Duke Park","Durham County Library"),"Outdoor");
  assert.equal(s("Storytime on the Lawn","Main Library Lawn","Durham County Library"),"Outdoor");
  assert.equal(s("Drop-in Art Making","Charles Street Building, Level 2A, Sculpture Court","Walters Art Museum"),"Indoor");
  assert.notEqual(s("Camp Branch Greenway Public Engagement Event","900 Bass Lake Road, Holly Springs","Town of Holly Springs"),"Outdoor");
  assert.equal(s("Downtown Doral Cinema Movie Night","Downtown Doral","To Do with Kids Miami · Instagram","Outdoor movie screening of holiday classics."),"Outdoor");
  assert.equal(s("Fall Festival","Tradewinds Park","City of Coconut Creek"),"Outdoor");
});
