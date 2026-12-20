import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {ticketLinkState,isTicketLink,isHappeningNow} from "../lib/event-detail";
import {ES,RU} from "../lib/i18n-dict";

const src=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");

const TZ="America/New_York";
// Sun Dec 20, 2026, 4:10 PM EST — Pedro at the Nutcracker, which started at 3 PM.
const NOW=new Date("2026-12-20T21:10:00.000Z");
const START=new Date("2026-12-20T20:00:00.000Z"); // 3:00 PM EST
const END=new Date("2026-12-20T22:00:00.000Z");   // 5:00 PM EST
const ALL_DAY=new Date("2026-12-20T05:00:00.000Z"); // midnight EST
const TM_URL="https://www.ticketmaster.com/arts-ballet-theatre-presents-the-nutcracker-ft-lauderdale-florida-12-20-2026/event/0D0064E6E710E707";

const tm=(over:Partial<{start:Date;end:Date|null;source:string;officialUrl:string}>)=>({
 source:"Ticketmaster",officialUrl:TM_URL,start:START,end:END,tz:TZ,...over,
});
const other=(over:Partial<{start:Date;end:Date|null;source:string;officialUrl:string}>)=>({
 source:"Broward County Library",officialUrl:"https://broward.libnet.info/event/17663179",start:START,end:END,tz:TZ,...over,
});

// ---- What counts as a ticket link ----

test("isTicketLink: Ticketmaster source, or a ticketmaster.com URL",()=>{
 assert.equal(isTicketLink(tm({})),true,"Ticketmaster source");
 assert.equal(isTicketLink(other({officialUrl:TM_URL})),true,"ticketmaster.com host on another source");
 assert.equal(isTicketLink(other({})),false,"organizer page is not a ticket link");
 assert.equal(isTicketLink(tm({officialUrl:""})),true,"Ticketmaster source alone is enough");
});

// ---- "Happening now": the same reading the cards use ----

test("isHappeningNow: started today and not over",()=>{
 assert.equal(isHappeningNow(tm({end:null}),NOW),true,"started 1h10m ago, no end time");
 assert.equal(isHappeningNow(tm({}),NOW),true,"started, end still ahead");
 assert.equal(isHappeningNow(tm({}),new Date("2026-12-20T19:30:00.000Z")),false,"before the 3 PM start");
 assert.equal(isHappeningNow(tm({}),new Date("2026-12-20T22:30:00.000Z")),false,"past the 5 PM end");
 assert.equal(isHappeningNow(tm({end:null}),new Date("2026-12-21T00:30:00.000Z")),false,"4.5h after start with no end time: over by the 4h rule");
 assert.equal(isHappeningNow(tm({end:null}),new Date("2026-12-20T23:30:00.000Z")),true,"3.5h after start with no end time: still on");
 assert.equal(isHappeningNow(tm({start:ALL_DAY,end:null}),NOW),false,"all-day listing has no start time");
 assert.equal(isHappeningNow(tm({}),new Date("2026-12-21T21:10:00.000Z")),false,"same time tomorrow is not today");
});

// ---- The detail page's link state ----

test("ticketLinkState: tickets before start, happening once on, info otherwise",()=>{
 assert.equal(ticketLinkState(tm({}),new Date("2026-12-20T19:30:00.000Z")),"tickets","Ticketmaster before start: the ticket button");
 assert.equal(ticketLinkState(tm({}),NOW),"happening","Ticketmaster after start: Happening now, no purchase button");
 assert.equal(ticketLinkState(tm({}),new Date("2026-12-20T22:30:00.000Z")),"tickets","Ticketmaster once ended: today's behavior, button as before");
 assert.equal(ticketLinkState(tm({start:ALL_DAY,end:null}),NOW),"tickets","Ticketmaster with no start time: unchanged");
 assert.equal(ticketLinkState(other({}),NOW),"info","organizer link after start: unchanged, it never goes dead");
 assert.equal(ticketLinkState(other({officialUrl:TM_URL}),NOW),"happening","ticketmaster.com URL on another source: same rule");
});

// ---- The new strings exist in Spanish and Russian ----

const DISCLAIMER="Event details come from public sources and can change. GoToday doesn't organize these events or sell tickets — please confirm the time, place, and tickets with the organizer or venue before you go.";

test("i18n: Happening now, View on Ticketmaster and the disclaimer in ES + RU",()=>{
 for(const [lang,dict] of [["es",ES],["ru",RU]] as const){
  assert.ok(dict["Happening now"]&&dict["Happening now"].length>0,`${lang}: Happening now`);
  assert.ok(dict["View on Ticketmaster"]&&dict["View on Ticketmaster"].length>0,`${lang}: View on Ticketmaster`);
  assert.ok(dict[DISCLAIMER]&&dict[DISCLAIMER].length>0,`${lang}: disclaimer`);
  assert.notEqual(dict[DISCLAIMER],DISCLAIMER,`${lang}: disclaimer is translated, not English`);
 }
});

// ---- The detail page renders the state ----

test("detail page: happening label + secondary link, no purchase button, disclaimer by the link",()=>{
 const page=src("../app/events/[id]/page.tsx");
 assert.ok(page.includes("ticketLinkState(e)"),"the page decides from ticketLinkState");
 assert.ok(page.includes('ticketState==="happening"'),"the happening branch exists");
 assert.ok(page.includes('?<span className="happeningNow"'),"the happening label replaces the button");
 assert.ok(page.includes('t("Happening now")'),"the label uses the existing Happening now string");
 assert.ok(page.includes(':<a className="btn primary" href={e.officialUrl}'),"the ticket/info button is only the other branch");
 assert.ok(page.includes('ticketState==="happening"&&<a className="ticketSecondary"'),"the Ticketmaster page stays reachable as a secondary link");
 assert.ok(page.includes('t("View on Ticketmaster")'),"the secondary link is labeled View on Ticketmaster");
 assert.ok(page.includes('className="disclaimer"'),"the disclaimer sits by the link");
 assert.ok(page.includes(`t("${DISCLAIMER}")`),"the disclaimer text is the agreed wording");
 assert.ok(page.indexOf('className="disclaimer"')>page.indexOf('className="ctaRow"'),"disclaimer comes right after the link row");
});

// ---- Cards never link to a ticket URL, so nothing changes there ----

test("cards and /me never link to a ticket URL",()=>{
 const card=src("../app/components/EventCard.tsx");
 assert.ok(!card.includes("officialUrl"),"cards link only to the detail page");
 assert.ok(!card.includes("ticketmaster"),"cards never mention Ticketmaster");
 const me=src("../app/me/page.tsx");
 assert.ok(!me.includes("officialUrl"),"the /me expanded detail never sees a ticket URL (its link is only the user's own created event)");
});

// ---- The footer carries the disclaimer on every page ----

test("footer: one site-wide footer with the disclaimer, no duplicate on the homepage",()=>{
 const layout=src("../app/layout.tsx");
 assert.ok(layout.includes("<SiteFooter/>"),"the layout renders the footer on every page");
 assert.ok(layout.includes('from "./components/SiteFooter"'),"the footer is imported");
 const footer=src("../app/components/SiteFooter.tsx");
 assert.ok(footer.includes(`t("${DISCLAIMER}")`),"the footer shows the full disclaimer");
 assert.ok(footer.includes('href="/me"')&&footer.includes('href="/privacy"')&&footer.includes('href="/terms"'),"the footer keeps the My GoToday / Privacy / Terms links");
 const home=src("../app/page.tsx");
 assert.ok(!home.includes("<footer"),"the homepage no longer has its own footer");
 const css=src("../app/globals.css");
 for(const cls of [".happeningNow",".ticketSecondary",".disclaimer",".siteDisclaimer",".footLinks"])assert.ok(css.includes(cls),`CSS has ${cls}`);
});
