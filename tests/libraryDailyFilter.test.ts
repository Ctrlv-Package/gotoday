import {test} from "node:test";
import assert from "node:assert/strict";
import {dailyOfferingKeys,isDailyOffering} from "../lib/ingestion/persist";
// Weston English Café, Dec 2026: the daily-offering filter (12+ dates per title|venue key)
// would start rejecting ALL Weston English Café from the Jan 3, 2027 ingest — including the
// Monday rows live on the site — because a 3x/week class reaches 12 dates as the 31-day
// window slides. Library sources are exempt from the rule; non-library sources still reject.
const row=(date:string,title="English Cafe Intermediate",venue="Weston Branch")=>({id:`x-${date}`,title,date,time:"10:30:00",venue} as any);
// The Dec 20 feed: 7 dates (Jan 4, 5, 6, 11, 12, 13, 19) — under the threshold.
const seven=["2027-01-04","2027-01-05","2027-01-06","2027-01-11","2027-01-12","2027-01-13","2027-01-19"];
// The Jan 3 run window (Jan 3–Feb 2): 12 dates. Jan 18 has no class (MLK Day) and Feb 1 has no
// Monday row, so Mondays are Jan 4, 11, 25; Tuesdays Jan 5, 12, 19, 26, Feb 2; Wednesdays Jan 6, 13, 20, 27.
const twelve=[...seven,"2027-01-20","2027-01-25","2027-01-26","2027-01-27","2027-02-02"];
// The Jan 4 run adds Wed Feb 3: 13 dates.
const thirteen=[...twelve,"2027-02-03"];
const key="english cafe intermediate|weston branch";

test("7 dates (Dec 20 feed) is under the daily threshold",()=>{
 assert.equal(dailyOfferingKeys(seven.map(d=>row(d))).has(key),false);
});

test("12 dates (Jan 3 run) and 13 dates (Jan 4 run) are daily keys",()=>{
 assert.equal(dailyOfferingKeys(twelve.map(d=>row(d))).has(key),true);
 assert.equal(dailyOfferingKeys(thirteen.map(d=>row(d))).has(key),true);
});

test("a library row with a 12- or 13-date key is NOT a daily offering",()=>{
 const d12=dailyOfferingKeys(twelve.map(d=>row(d))),d13=dailyOfferingKeys(thirteen.map(d=>row(d)));
 for(const source of ["Broward County Library","Palm Beach County Library","Boca Raton Public Library"]){
  assert.equal(isDailyOffering(row("2027-01-04"),d12,source),false,source);
  assert.equal(isDailyOffering(row("2027-01-04"),d13,source),false,source);
 }
});

test("a non-library row with a 12-date key still IS a daily offering",()=>{
 const d12=dailyOfferingKeys(twelve.map(d=>row(d)));
 assert.equal(isDailyOffering(row("2027-01-04"),d12,"City of Weston"),true);
 assert.equal(isDailyOffering(row("2027-01-04"),d12,"City of Weston","instagram"),true);
 // Under the threshold it is not daily for anyone.
 assert.equal(isDailyOffering(row("2027-01-04"),dailyOfferingKeys(seven.map(d=>row(d))),"City of Weston"),false);
});

test("the ticketmaster exemption still holds",()=>{
 const d12=dailyOfferingKeys(twelve.map(d=>row(d)));
 assert.equal(isDailyOffering(row("2027-01-04"),d12,"Ticketmaster","ticketmaster"),false);
});

test("the key is case-insensitive",()=>{
 const rows=[...twelve.map(d=>row(d,"ENGLISH CAFE INTERMEDIATE"))];
 assert.equal(dailyOfferingKeys(rows).has(key),true);
 assert.equal(isDailyOffering(row("2027-01-04","ENGLISH CAFE INTERMEDIATE"),dailyOfferingKeys(rows),"Broward County Library"),false);
});
