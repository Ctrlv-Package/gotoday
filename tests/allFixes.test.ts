import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {calWaiting} from "../lib/time";
import {nextOccurrence,occurrences,describe} from "../lib/repeat";
import {followedPlaceholder} from "../lib/me";
import {ES,RU} from "../lib/i18n-dict";

const src=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");

// ---- Item 1: the Outlook switch works ----

// The waiting window is 15 minutes for every app — the component's poll window.
// After it the switch falls back off on its own, so a tap that never turned into a
// subscription stops sitting on for hours. A later first fetch still turns it on
// for real, via the added list.
const now=new Date("2026-12-19T12:00:00.000Z").getTime();
const at=(hoursAgo:number)=>new Date(now-hoursAgo*3600e3).toISOString();
const apps=(...clients:string[])=>clients.map(c=>({client:c}));

test("calWaiting: waiting just after the tap",()=>{
 assert.equal(calWaiting("Outlook",at(0.1),[],[],now),true);
 assert.equal(calWaiting("Google Calendar",at(0.1),[],[],now),true);
});

test("calWaiting: the window runs out and the switch falls back off",()=>{
 assert.equal(calWaiting("Outlook",at(0.24),[],[],now),true);   // 14.4 min: still waiting
 assert.equal(calWaiting("Outlook",at(0.26),[],[],now),false);  // 15.6 min: back off
 assert.equal(calWaiting("Google Calendar",at(0.24),[],[],now),true);
 assert.equal(calWaiting("Google Calendar",at(0.26),[],[],now),false);
 assert.equal(calWaiting("Outlook",at(5),[],[],now),false);     // the old 6-hour window is gone
 assert.equal(calWaiting("Google Calendar",at(23),[],[],now),false);   // and the old day-long one too
});

test("calWaiting: connected or paused is not waiting",()=>{
 assert.equal(calWaiting("Outlook",at(0.1),apps("Outlook"),[],now),false);
 assert.equal(calWaiting("Outlook",at(0.1),[],["Outlook"],now),false);
});

test("calWaiting: nothing tapped is not waiting",()=>{
 assert.equal(calWaiting(null,null,[],[],now),false);
 assert.equal(calWaiting("Outlook",null,[],[],now),false);
});

test("flipping off while waiting cancels the add instead of resetting the link",()=>{
 const route=src("../app/api/me/calendar/route.ts");
 assert.ok(route.includes('"clicked" in b'),"clicked:null is handled, not mistaken for a reset");
 assert.ok(route.includes("cal_clicked_at=null,cal_clicked=null"),"the marker is cleared");
});

// ---- Item 2: the Date TBA photo actually shows ----

// The /me lookup verifies stored copies the way the search listing does: a copy
// whose bytes are gone is swapped for a library photo, and every picture gets a
// library backup — so a card never falls back to the emoji tile.
test("me page verifies stored pictures and attaches a backup, like the listing does",()=>{
 const page=src("../app/me/page.tsx");
 assert.ok(page.includes("existingImageKeys(ownKeys)"),"stored copies are checked");
 assert.ok(page.includes("if(m&&!have.has(m[1]))"),"a missing copy is swapped, not served");
 assert.ok(page.includes("stockFor(r,new Set([img]),{eventId:String(r.id)})"),"the swap skips the dead key");
 assert.ok(page.includes("savedBackup"),"backups are tracked");
 assert.ok(page.includes("backupImage:savedBackup.get(r.id)||undefined"),"saved and next cards carry a backup");
 assert.ok(page.includes("f.last?savedBackup.get(f.last.id):undefined"),"TBA cards carry a backup");
});

test("followedPlaceholder carries the backup photo; the note stays off when a photo exists",()=>{
 const f={seriesId:7,title:"Weston Dog Fest",town:"Weston, FL",next:null,
  last:{id:55,title:"Weston Dog Fest",start:new Date("2026-03-15T14:00:00.000Z"),end:null,tz:"America/New_York",venue:"Weston Regional Park",city:"Weston, FL",image:"/img/abcdef0123456789abcdef01",description:"Dogs!",cancelled:false,source:"City of Weston",date:"2026-03-15",time:"10:00:00",isFree:true,category:"Local",genre:"",tags:[],facets:["Free"]}};
 const p=followedPlaceholder(f as any,"Last time March 15, 2026. We'll add it as soon as it's listed.","Photo coming once the next date is announced","/img/abcdef0123456789abcdef01","/img/0123456789abcdef01234567");
 assert.equal(p.card.image,"/img/abcdef0123456789abcdef01");
 assert.equal(p.card.backupImage,"/img/0123456789abcdef01234567");
 assert.equal(p.photoNote,undefined);
});

// A photo that fails to load on a card with a note shows the note, never the icon.
test("EventCard: a failed photo on a card with a note shows the note, not the icon",()=>{
 const card=src("../app/components/EventCard.tsx");
 assert.ok(card.includes('photoNote?<span className="noPhotoNote" style={{display:"none"}}>{photoNote}</span>'),"the note is hidden behind the photo, ready to be revealed on error");
 assert.ok(card.includes('<span className="noPhotoNote">{photoNote}</span>'),"a card with no photo still shows the note outright");
 assert.ok(card.includes(':<span><i>{artFor(e).icon}</i></span>}'),"cards without a note keep their icon tile");
});

// ---- Item 3: Repost on past events, all my events always visible ----

test("past cards show Repost instead of Manage; upcoming cards keep Manage",()=>{
 const page=src("../app/me/page.tsx");
 assert.ok(page.includes("{past\n    ?c.ownerToken&&<Link className=\"btn ghost small\" href={`/create?from=${c.ownerToken}`}>{t(\"Repost\")}</Link>\n    :c.ownerToken&&<Link className=\"btn ghost small\" href={`/manage/${c.ownerToken}`}>{t(\"Manage\")}</Link>}"),"Repost replaces Manage on past cards only");
 assert.ok(!page.includes('{t("Create again")}'),"the old label is gone");
});

test("Repost is translated in ES and RU; the old label is gone",()=>{
 assert.equal(ES["Repost"],"Republicar");
 assert.equal(RU["Repost"],"Опубликовать снова");
 assert.ok(!("Create again" in ES)&&!("Create again" in RU),"old label is gone from both dicts");
});

// Repost posts a NEW event: the create form only ever POSTs to /api/community,
// and the prefill only READS the old event (with its date cleared) — the original
// is never updated.
test("repost submits as a new event; the original is never touched",()=>{
 const create=src("../app/create/page.tsx");
 assert.ok(create.includes('fetch("/api/community",{method:"POST"'),"submit creates an event");
 assert.ok(create.includes('fetch("/api/community/manage",{headers:{authorization:`Bearer ${from}`},cache:"no-store"})'),"the prefill only reads the old event");
 assert.ok(!create.includes('method:"PUT"'),"no update call anywhere on the create page");
 assert.ok(create.includes('date:""'),"the prefill clears the date so a new one must be picked");
});

// ---- Item 4: the Oct 23 vs Oct 24 mismatch is two different occurrences ----

// Trunk or Treat repeats yearly on the 4th Saturday of October. Its stored date is
// Oct 24, 2026 — but the event page shows the NEXT occurrence, which is Oct 23, 2027.
// Both days are right; the year was missing from both, which made them look wrong.
test("Trunk or Treat: the page's Oct 23 is next year's 4th Saturday, not a bug",()=>{
 const r={kind:"yearly",days:[6],by:"nth",until:""} as const;
 assert.equal(new Date(Date.UTC(2026,9,24)).getUTCDay(),6,"Oct 24, 2026 is a Saturday");
 assert.deepEqual(occurrences("2026-10-24",r as any,"2026-10-01","2026-12-31",5),["2026-10-24"]);
 assert.equal(nextOccurrence("2026-10-24",r as any,"2026-12-19"),"2027-10-23");
 assert.equal(new Date(Date.UTC(2027,9,23)).getUTCDay(),6,"Oct 23, 2027 is a Saturday");
 assert.equal(describe("2026-10-24",r as any),"Every year on the 4th Saturday of October");
});

test("event page prints the year when the shown date isn't this year",()=>{
 const page=src("../app/e/[token]/page.tsx");
 assert.ok(page.includes("date.slice(0,4)===yr"),"the shown year is compared with this year");
 assert.ok(page.includes('year:"numeric"'),"a different year is printed");
});
