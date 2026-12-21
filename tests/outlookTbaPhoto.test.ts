import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {followedPlaceholder} from "../lib/me";
import {ES,RU} from "../lib/i18n-dict";

const src=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");

// A calendar you never added shows its switch off, and the switch works — but it is
// the only way to add: there are no "Add to …" buttons. Flipping it on asks first,
// in an in-page prompt; only tapping "Add to …" there opens the provider's add page
// and marks it waiting. It only shows Connected once the app's first fetch lands,
// and falls back off within 15 minutes if that never happens.
test("never-added app: switch off but flippable, flipping on asks first",()=>{
 const parts=src("../app/me/parts.tsx");
 assert.ok(parts.includes("addedList.includes(app)"),"ever-added is tracked");
 assert.ok(parts.includes('aria-checked={(added||(waiting&&st.clicked===app))&&!off}'),"switch is on for an added app — or one waiting for its first fetch");
 assert.ok(parts.includes("disabled={savingApp===app}"),"the switch is never locked");
 assert.ok(!parts.includes("disabled={savingApp===app||!added}"),"no lock left for never-added apps");
 assert.ok(!parts.includes("if(savingApp||!addedList.includes(app))return;"),"flip no longer refuses never-added apps");
 assert.ok(!parts.includes('{!off&&!connected&&<a className="btn ghost small"'),"no Add button: the switch is the only way to add");
 // Flipping a never-added switch on opens the prompt, not the provider's page.
 assert.ok(parts.includes("setPromptApp(app)"),"flipping on asks first");
 assert.ok(parts.includes('className="promptOverlay"'),"the prompt is rendered");
 assert.ok(parts.includes('t("Cancel")'),"the prompt has a Cancel button");
 assert.ok(parts.includes("onClick={()=>setPromptApp(null)}"),"cancelling closes the prompt and leaves the switch off");
 // Only the prompt's "Add to …" opens the provider's add page and records the tap.
 assert.ok(parts.includes('window.open(url,"_blank","noreferrer")'),"confirming opens the provider's add page");
 assert.ok(parts.includes("window.location.href=url"),"Apple's add page opens the same way");
 assert.ok(parts.includes("JSON.stringify({clicked:app})"),"confirming records the tap");
 assert.ok(parts.includes("JSON.stringify({clicked:null})"),"flipping off while waiting cancels the add");
 // The waiting poll refreshes status from the server, so the switch turns on by
 // itself once the app's first fetch lands — nothing else flips it.
 assert.ok(parts.includes('fetch("/api/me/calendar",{cache:"no-store"})'));
 assert.ok(parts.includes("if(r?.ok)setSt(r);"));
});

// "Ever added" has no 30-day window: an app added long ago that hasn't fetched
// lately must not flip itself off. The display list keeps its 30-day filter;
// the added list must not.
test("ever-added has no 30-day window",()=>{
 const me=src("../lib/me.ts");
 assert.ok(me.includes("select distinct client from calendar_clients where user_id=$1"),"added is every client ever, not recent ones");
 const addedLine=me.split("select distinct client from calendar_clients")[1].split("\n")[0];
 assert.ok(!addedLine.includes("30 days"),"no time filter on the added query");
 assert.ok(me.includes("added,clickedAt"),"status returns the added list");
 assert.ok(me.includes("last_seen>now()-interval '30 days'"),"the display list still keeps its window");
});

// After a link reset the old subscriptions are gone, so the added list resets too.
test("link reset clears the added list",()=>{
 const parts=src("../app/me/parts.tsx");
 assert.ok(parts.includes("setSt({apps:[],added:[]})"));
});

// Date TBA card: the last occurrence's photo stands in. Once the next date is
// announced the next occurrence's card takes over with the new photo on its own
// (the next path already uses rowCard) — no change needed there.
test("TBA card shows the last occurrence's photo",()=>{
 const f={seriesId:7,title:"Weston Dog Fest",town:"Weston, FL",next:null,
  last:{id:55,title:"Weston Dog Fest",start:new Date("2026-03-15T14:00:00.000Z"),end:null,tz:"America/New_York",venue:"Weston Regional Park",city:"Weston, FL",image:"/img/abcdef0123456789abcdef01",description:"Dogs!",cancelled:false,source:"City of Weston",date:"2026-03-15",time:"10:00:00",isFree:true,category:"Local",genre:"",tags:[],facets:["Free"]}};
 const p=followedPlaceholder(f as any,"Last time March 15, 2026. We'll add it as soon as it's listed.","Photo coming once the next date is announced","/img/abcdef0123456789abcdef01");
 assert.equal(p.card.image,"/img/abcdef0123456789abcdef01");
 assert.equal(p.card.venue,"Weston Regional Park");
 assert.equal(p.photoNote,undefined);
 assert.equal(p.href,"/events/db-55");
});

// No photo anywhere: a text note, never the pin tile.
test("TBA card with no photo carries the note, and the card renders it instead of the pin",()=>{
 const f={seriesId:7,title:"Weston Dog Fest",town:"Weston, FL",next:null,
  last:{id:55,title:"Weston Dog Fest",start:new Date("2026-03-15T14:00:00.000Z"),end:null,tz:"America/New_York",venue:"Weston Regional Park",city:"Weston, FL",image:null,description:"Dogs!",cancelled:false,source:"City of Weston",date:"2026-03-15",time:"10:00:00",isFree:true,category:"Local",genre:"",tags:[],facets:["Free"]}};
 const p=followedPlaceholder(f as any,"Last time March 15, 2026. We'll add it as soon as it's listed.","Photo coming once the next date is announced");
 assert.equal(p.card.image,undefined);
 assert.equal(p.photoNote,"Photo coming once the next date is announced");
 const card=src("../app/components/EventCard.tsx");
 assert.ok(card.includes("photoNote?:string"),"EventCard takes the note");
 assert.ok(card.includes('<span className="noPhotoNote">{photoNote}</span>'),"the note replaces the tile");
 assert.ok(card.includes(":<span><i>{artFor(e).icon}</i></span>}"),"other cards keep their icon tile");
 const css=src("../app/globals.css");
 assert.ok(css.includes(".pic .noPhotoNote{"),"the note is styled");
});

// The page feeds last occurrences into the same picture lookup as saved rows,
// and hands the photo and the note to the card.
test("page resolves last-occurrence photos and passes photoNote to the card",()=>{
 const page=src("../app/me/page.tsx");
 assert.ok(page.includes("...following.map(f=>f.last).filter((x):x is MyEventRow=>!!x)"),"last rows join the picture lookup");
 assert.ok(page.includes('t("Photo coming once the next date is announced")'));
 assert.ok(page.includes("followedPlaceholder(f,desc,t(\"Photo coming once the next date is announced\"),f.last?savedPics.get(f.last.id):undefined,f.last?savedBackup.get(f.last.id):undefined,f.last?stockIds.has(f.last.id):undefined)"));
 assert.ok(page.includes("photoNote={p.photoNote}"));
});

// The last occurrence comes back as a full row now, not just id + date.
test("followedSeries fetches the last occurrence as a full row",()=>{
 const me=src("../lib/me.ts");
 assert.ok(me.includes("last:MyEventRow|null"),"last is a full row in the type");
 const lastQuery=me.split("const last=(await db.query(")[1].split("const N=")[0];
 assert.ok(lastQuery.includes("${COLS}"),"last selects the full columns");
 assert.ok(lastQuery.includes("join sources s on s.id=e.source_id"),"last joins sources like next does");
 assert.ok(lastQuery.includes("left join venues v on v.id=e.venue_id"),"last joins venues like next does");
 assert.ok(me.includes("L=new Map(last.map((r:any)=>[r.series_id,row(r)]))"),"last rows go through the same mapping");
});

// The new string is translated, like every other user-facing string.
test("no-photo note is translated in ES and RU",()=>{
 const s="Photo coming once the next date is announced";
 assert.ok(ES[s]?.length,`ES missing: ${s}`);
 assert.ok(RU[s]?.length,`RU missing: ${s}`);
});
