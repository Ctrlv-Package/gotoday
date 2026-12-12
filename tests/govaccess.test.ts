import {test} from "node:test";
import assert from "node:assert/strict";
import {parseGovAccessTiles} from "../lib/sources/govaccess";
import {parseTimeRange} from "../lib/sources/opencities";

// A Weston-style tile: startDate microdata, the time range printed in the tile text,
// no endDate microdata. (Symphony in the Park, Dec 2026: the tile showed
// "5:00 PM - 6:15 PM" and the row still came back with no end time.)
const tile=(o:{start?:string;end?:string;timeText?:string;desc?:string})=>`<li class="vi-events-tiles-item">
 <a href="/Home/Components/Calendar/Event/3764/20?curm=12&amp;cury=2026" aria-label="Symphony in the Park: Holiday Favorites">
 <span itemprop="summary">Symphony in the Park: Holiday Favorites</span>
 ${o.start?`<time itemprop="startDate" datetime="${o.start}">Dec 12</time>`:""}
 ${o.end?`<time itemprop="endDate" datetime="${o.end}"></time>`:""}
 <span>${o.timeText??"5:00 PM - 6:15 PM"}</span>
 <p>${o.desc??"Enjoy a holiday concert al fresco. NEW LOCATION"}</p>
 </a></li>`;

test("parseTimeRange: a printed range, en-dash, no minutes, none",()=>{
 assert.deepEqual(parseTimeRange("5:00 PM - 6:15 PM"),{start:"17:00:00",end:"18:15:00"});
 assert.deepEqual(parseTimeRange("5:00 PM – 6:15 PM"),{start:"17:00:00",end:"18:15:00"});
 assert.deepEqual(parseTimeRange("9 AM - 5 PM"),{start:"09:00:00",end:"17:00:00"});
 assert.equal(parseTimeRange("Doors open at 5:00 PM"),null);
 assert.equal(parseTimeRange("nothing here"),null);
});

test("tile without endDate microdata takes its end from the printed range",()=>{
 const out=parseGovAccessTiles(tile({start:"2026-12-12T17:00:00-05:00"}),"https://www.westonfl.org");
 assert.equal(out.length,1);
 assert.equal(out[0].date,"2026-12-12");
 assert.equal(out[0].time,"17:00:00");
 assert.equal(out[0].endTime,"18:15:00");
});

test("tile with endDate microdata keeps it over the printed range",()=>{
 const out=parseGovAccessTiles(tile({start:"2026-12-12T17:00:00-05:00",end:"2026-12-12T18:30:00-05:00"}),"https://www.westonfl.org");
 assert.equal(out[0].endTime,"18:30:00");
});

test("a range in the description that is not the event's time is ignored",()=>{
 const out=parseGovAccessTiles(tile({start:"2026-12-12T17:00:00-05:00",timeText:"5:00 PM",desc:"Open 9:00 AM - 5:00 PM for viewing."}),"https://www.westonfl.org");
 assert.equal(out[0].time,"17:00:00");
 assert.equal(out[0].endTime,"");
});

test("tile with no range at all keeps no end time",()=>{
 const out=parseGovAccessTiles(tile({start:"2026-12-12T17:00:00-05:00",timeText:"5:00 PM",desc:"Enjoy a holiday concert al fresco."}),"https://www.westonfl.org");
 assert.equal(out[0].endTime,"");
});

test("date-only tile takes start and end from the printed range",()=>{
 const html=`<li class="vi-events-tiles-item">
  <a href="/Home/Components/Calendar/Event/3764/20?curm=12&amp;cury=2026" aria-label="Symphony in the Park: Holiday Favorites">
  <span itemprop="summary">Symphony in the Park: Holiday Favorites</span>
  <span>12/12/2026</span><span>5:00 PM - 6:15 PM</span>
  <p>Enjoy a holiday concert al fresco.</p>
  </a></li>`;
 const out=parseGovAccessTiles(html,"https://www.westonfl.org");
 assert.equal(out.length,1);
 assert.equal(out[0].date,"2026-12-12");
 assert.equal(out[0].time,"17:00:00");
 assert.equal(out[0].endTime,"18:15:00");
});
