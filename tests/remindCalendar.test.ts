import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {followedPlaceholder} from "../lib/me";
import {icsFeed} from "../lib/calendar";
import {ES,RU} from "../lib/i18n-dict";

const src=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");

// Remind-me cards: a followed series renders the same EventCard as a saved event.
// The placeholder (no next date yet) is the same card shape with no cost badge —
// the date reads "Date TBA" and it links to the last occurrence. Its photo is the
// last occurrence's; when there truly is no photo it carries a text note instead,
// never the pin tile.
const followed=(over:any={})=>({seriesId:7,title:"Weston Dog Fest",town:"Weston, FL",
 next:{id:99,title:"Weston Dog Fest",start:new Date("2027-03-13T14:00:00.000Z"),end:null,tz:"America/New_York",venue:"Weston Regional Park",city:"Weston, FL",image:"/img/0123456789abcdef01234567",description:"Dogs!",cancelled:false,source:"City of Weston",date:"2027-03-13",time:"10:00:00",isFree:true,category:"Local",genre:"",tags:[],facets:["Free"]},
 last:{id:55,title:"Weston Dog Fest",start:new Date("2026-03-15T14:00:00.000Z"),end:null,tz:"America/New_York",venue:"Weston Regional Park",city:"Weston, FL",image:"/img/abcdef0123456789abcdef01",description:"Dogs!",cancelled:false,source:"City of Weston",date:"2026-03-15",time:"10:00:00",isFree:true,category:"Local",genre:"",tags:[],facets:["Free"]},...over});

test("followedPlaceholder: links to the last occurrence, shows its photo, no cost badge, no date",()=>{
 const p=followedPlaceholder(followed(), "Last time March 15, 2026. We'll add it as soon as it's listed.","Photo coming once the next date is announced","/img/abcdef0123456789abcdef01");
 assert.equal(p.href,"/events/db-55");
 assert.equal(p.hideCost,true);
 assert.equal(p.card.title,"Weston Dog Fest");
 assert.equal(p.card.date,"");
 assert.equal(p.card.city,"Weston, FL");
 assert.equal(p.card.venue,"Weston Regional Park");
 assert.equal(p.card.image,"/img/abcdef0123456789abcdef01");
 assert.equal(p.photoNote,undefined);
 assert.ok(p.card.desc.includes("Last time"));
});

test("followedPlaceholder: no last occurrence means no link at all (not a dead one), and a text note instead of the pin",()=>{
 const p=followedPlaceholder(followed({last:null}), "We'll add it as soon as it's listed.","Photo coming once the next date is announced");
 assert.equal(p.href,null);
 assert.equal(p.hideCost,true);
 assert.equal(p.card.title,"Weston Dog Fest");
 assert.equal(p.card.image,undefined);
 assert.equal(p.photoNote,"Photo coming once the next date is announced");
});

// Calendar toggle: OFF serves a valid but empty feed (subscribed apps clear the
// events; a 404 would leave stale ones and an error). The empty-feed shape itself
// is already proven by the calendar tests; here it is the OFF contract.
test("feed off: an empty feed is a valid calendar with no events",()=>{
 const feed=icsFeed("GoToday",[]);
 assert.ok(feed.includes("BEGIN:VCALENDAR"));
 assert.ok(feed.includes("X-WR-CALNAME:GoToday"));
 assert.ok(!feed.includes("BEGIN:VEVENT"));
 assert.ok(feed.includes("END:VCALENDAR"));
});

// Default-on: the flag is added with NOT NULL DEFAULT TRUE, so every existing user
// keeps syncing and nobody is silently turned off by the deploy.
test("calendar flag defaults on for existing users",()=>{
 const schema=src("../lib/schema.ts");
 assert.ok(schema.includes("alter table users add column if not exists cal_enabled boolean not null default true"));
});

// The toggle endpoint flips the flag (no token regeneration: turning it back on
// restores the same feed URL), and the status read returns it.
test("toggle endpoint stores the flag and the status read returns it",()=>{
 const route=src("../app/api/me/calendar/route.ts");
 assert.ok(route.includes('typeof b.enabled==="boolean"'));
 assert.ok(route.includes("update users set cal_enabled=$1 where id=$2"));
 assert.ok(route.includes("enabled:b.enabled"));
 const me=src("../lib/me.ts");
 assert.ok(me.includes("coalesce(cal_enabled,true) as cal_enabled"));
 assert.ok(me.includes("enabled:r.cal_enabled!==false"));
});

// The feed route serves the empty feed when the flag is off, and does not record
// the fetch as a connected app.
test("feed route gates on the flag before recording anything",()=>{
 const route=src("../app/cal/[token]/route.ts");
 assert.ok(route.includes("coalesce(cal_enabled,true) as cal_enabled"));
 const gate=route.indexOf("if(!u.cal_enabled)");
 assert.ok(gate>0);
 assert.ok(route.slice(gate,gate+200).includes('icsFeed("GoToday",[])'));
 assert.ok(route.indexOf("if(!u.cal_enabled)")<route.indexOf("calendar_clients"));
});

// The Remind-me section renders cards, not the old text rows.
test("Remind-me section renders EventCards, no meList rows",()=>{
 const page=src("../app/me/page.tsx");
 assert.ok(page.includes('<div className="grid">{following.map(f=>remindCard(f))}</div>'));
 assert.ok(!page.includes("meList"),"text rows are gone from My GoToday");
 assert.ok(!page.includes("meNo"));
});

// The new toggle strings are translated, like every other user-facing string.
test("calendar toggle strings are translated in ES and RU",()=>{
 for(const s of ["Sync saved events to my calendar",
  "Your saved events won't appear in your calendar while this is off. Turn it back on to resume syncing — your link stays the same.",
  "Couldn't change the setting. Please try again."]){
  assert.ok(ES[s]?.length,`ES missing: ${s}`);
  assert.ok(RU[s]?.length,`RU missing: ${s}`);
 }
});
