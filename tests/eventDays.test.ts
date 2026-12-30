import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runDates,occurrenceDays,shiftToDate} from "../lib/event-days";

const src=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");

// An exhibition: Wed Dec 10, 2026, 12:00 PM ET, through Mon Jan 18, 2027, 8:00 PM ET.
const expo={start:new Date("2026-12-10T17:00:00Z"),end:new Date("2027-01-19T01:00:00Z"),tz:"America/New_York"};

test("runDates: past days are not offered, the run's last day is included",()=>{
 assert.deepEqual(runDates("2026-12-10","2027-01-18","2026-12-30").length,20);
 assert.equal(runDates("2026-12-10","2027-01-18","2026-12-30")[0],"2026-12-30");
 assert.equal(runDates("2026-12-10","2027-01-18","2027-01-18")[0],"2027-01-18");
 assert.deepEqual(runDates("2026-12-10","2026-12-20","2026-12-30"),[],"a run that is over offers nothing");
 assert.deepEqual(runDates("2027-02-01","2027-02-03","2026-12-30"),["2027-02-01","2027-02-02","2027-02-03"]);
 assert.equal(runDates("2026-01-01","2027-12-31","2026-06-01").length,200,"the picker is capped");
});

test("occurrenceDays: a run lists today through the last day, each with the day's times",()=>{
 const days=occurrenceDays(expo,{now:new Date("2026-12-30T15:00:00Z")});
 assert.equal(days.length,20);
 assert.equal(days[0].date,"2026-12-30");
 assert.equal(days[days.length-1].date,"2027-01-18");
 assert.equal(days[0].timeLabel,"12:00 PM – 8:00 PM");
 assert.equal(days[0].allDay,false);
});

test("occurrenceDays: a single-day event gives its one day; an all-day run has no times",()=>{
 const one=occurrenceDays({start:new Date("2027-03-05T23:00:00Z"),end:new Date("2027-03-06T01:00:00Z"),tz:"America/New_York"},{now:new Date("2026-12-30T15:00:00Z")});
 assert.deepEqual(one.map(d=>d.date),["2027-03-05"]);
 const fair=occurrenceDays({start:new Date("2027-03-05T05:00:00Z"),end:new Date("2027-03-08T04:00:00Z"),tz:"America/New_York"},{now:new Date("2027-03-01T15:00:00Z")});
 assert.deepEqual(fair.map(d=>d.date),["2027-03-05","2027-03-06","2027-03-07"]);
 assert.ok(fair.every(d=>d.allDay&&d.timeLabel===""));
});

test("shiftToDate: the picked day carries the listing's own times, in its own timezone",()=>{
 const s=shiftToDate(expo,"2027-01-10");
 assert.ok(s);
 assert.equal(s.start.toISOString(),"2027-01-10T17:00:00.000Z","noon in EST");
 assert.equal(s.end?.toISOString(),"2027-01-11T01:00:00.000Z","8 PM close in EST");
 // A summer date is EDT: the same wall-clock times sit an hour earlier in UTC.
 const summer={start:new Date("2027-07-01T16:00:00Z"),end:new Date("2027-08-01T00:00:00Z"),tz:"America/New_York"};
 const j=shiftToDate(summer,"2027-07-15");
 assert.equal(j?.start.toISOString(),"2027-07-15T16:00:00.000Z","noon in EDT");
 assert.equal(shiftToDate(expo,"2027-01-19"),null,"after the run");
 assert.equal(shiftToDate(expo,"2026-12-09"),null,"before the run");
 assert.equal(shiftToDate(expo,"next Friday"),null,"not a date");
});

test("saving asks a guest to sign in, and never writes a browser-only save",()=>{
 const btn=src("../app/components/SaveButton.tsx");
 assert.ok(btn.includes("why=save"),"the heart sends guests to sign in, saying why");
 assert.ok(btn.includes('searchParams.get("save")'),"the save finishes when they come back");
 const saved=src("../app/components/saved.ts");
 const body=saved.slice(saved.indexOf("export async function setSaved"),saved.indexOf("export async function recordCalAdd"));
 assert.ok(!body.includes("setGuest("),"setSaved no longer writes device-local saves");
 assert.ok(body.includes("Sign in to save"),"setSaved refuses a guest outright");
});

test("the calendar feed serves Calendar-button adds, not saves",()=>{
 const me=src("../lib/me.ts");
 const fn=me.slice(me.indexOf("export async function calendarEvents"));
 assert.ok(fn.includes("calendar_adds"),"the feed reads the picked days");
 assert.ok(!fn.includes("savedEvents("),"saving alone no longer lands an event in the feed");
 const schema=src("../lib/schema.ts");
 assert.ok(schema.includes("create table if not exists calendar_adds"),"the adds table is created with the rest");
});

test("the calendar button asks which day, and never locks after an add",()=>{
 const add=src("../app/components/AddToCalendar.tsx");
 assert.ok(add.includes('t("Which day?")'),"a multi-day event opens on the day picker");
 assert.ok(add.includes("d=${picked.date}"),"the picked day rides on every calendar link");
 const choice=src("../app/components/CalendarChoice.tsx");
 assert.ok(!choice.includes("isSaved"),"the calendar state no longer keys off saves");
 assert.ok(choice.includes("recordCalAdd"),"adds are recorded from the calendar flow only");
 assert.ok(choice.includes("!multi"),"a multi-day event never renders the finished state");
});
