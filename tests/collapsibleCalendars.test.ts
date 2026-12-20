import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {clientFromUA,CAL_APPS} from "../lib/me";
import {ES,RU} from "../lib/i18n-dict";

const src=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");

// The feed tells the apps apart by User-Agent — that is what makes a toggle per
// calendar real: pausing Apple serves Apple an empty feed while Google keeps syncing.
test("clientFromUA names the three apps, never a browser",()=>{
 assert.deepEqual(CAL_APPS,["Google Calendar","Apple Calendar","Outlook"]);
 assert.equal(clientFromUA("Google-Calendar-Importer"),"Google Calendar");
 assert.equal(clientFromUA("FeedFetcher-Google"),"Google Calendar");
 assert.equal(clientFromUA("dataaccessd/1.0"),"Apple Calendar");
 assert.equal(clientFromUA("CalendarAgent/123"),"Apple Calendar");
 assert.equal(clientFromUA("Outlook/16.0"),"Outlook");
 assert.equal(clientFromUA("Microsoft Office/16.0"),"Outlook");
 assert.equal(clientFromUA("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"),null);
 assert.equal(clientFromUA("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"),null);
});

test("clientFromUA: an app we can't name is never blocked",()=>{
 assert.equal(clientFromUA("SomeFetcher/1.0"),"your calendar app");
 assert.equal(clientFromUA(""),"your calendar app");
});

// Per-app paused state: one text[] column, empty by default — every existing user
// keeps all three apps syncing, nobody is silently turned off by the deploy.
test("calendar flag defaults on for every app",()=>{
 const schema=src("../lib/schema.ts");
 assert.ok(schema.includes("alter table users add column if not exists cal_disabled text[] not null default '{}'"));
});

// The feed route: master off still gates first (the #79 contract), then the per-app
// gate — only for a named app in the user's disabled list, before anything is recorded.
test("feed route gates per app before recording anything",()=>{
 const route=src("../app/cal/[token]/route.ts");
 assert.ok(route.includes("coalesce(cal_disabled,'{}') as cal_disabled"));
 assert.ok(route.includes("const client=clientFromUA(ua);"));
 const master=route.indexOf("if(!u.cal_enabled)");
 assert.ok(master>0);
 assert.ok(route.indexOf("calendar_clients")>master);
 const gate=route.indexOf('(u.cal_disabled||[]).includes(client)');
 assert.ok(gate>0);
 assert.ok(route.includes('client!=="your calendar app"'));
 assert.ok(route.slice(gate,gate+120).includes('icsFeed("GoToday",[])'));
 assert.ok(gate<route.indexOf("calendar_clients"));
});

// The toggle endpoint flips one app's flag (no token regeneration) and returns the
// new disabled list; anything that isn't one of the three apps is rejected.
test("per-app toggle endpoint stores the flag and returns the disabled list",()=>{
 const route=src("../app/api/me/calendar/route.ts");
 assert.ok(route.includes('typeof b.app==="string"&&typeof b.enabled==="boolean"'));
 assert.ok(route.includes("(CAL_APPS as readonly string[]).includes(app)"));
 assert.ok(route.includes("array_remove(coalesce(cal_disabled,'{}'),$1)"));
 assert.ok(route.includes("array_append(coalesce(cal_disabled,'{}'),$1)"));
 assert.ok(route.includes("disabled:r.rows[0]?.disabled||[]"));
 assert.ok(route.includes("status:400"));
});

// A paused app reads as not connected: its calendar_clients row is kept (so the status
// comes back the moment it's turned on again) but it doesn't count — in the status
// read or on event pages.
test("paused apps read as not connected",()=>{
 const me=src("../lib/me.ts");
 assert.ok(me.includes("coalesce(cal_disabled,'{}') as cal_disabled"));
 assert.ok(me.includes("apps.filter((a:any)=>!disabled.includes(a.client))"));
 assert.ok(me.includes("not (cal_client = any(coalesce(cal_disabled,'{}')))"));
 assert.ok(me.includes("not (cal_clicked = any(coalesce(cal_disabled,'{}')))"));
 assert.ok(me.includes("not (c.client = any(coalesce(u.cal_disabled,'{}')))"));
});

// The sections fold: Saved starts open, Remind me and My events start closed, the
// count stays visible on the header when collapsed, and the inner "Recently passed"
// fold in Saved is untouched. My events has no inner fold: past events are always
// visible, with a plain label instead of a collapsed group.
test("sections are collapsible with Saved open and the others closed",()=>{
 const page=src("../app/me/page.tsx");
 assert.ok(page.includes('<details open>\n      <summary>{t("Saved|list")} <span className="count">{upcoming.length}</span></summary>'));
 assert.ok(page.includes('<details>\n      <summary>{t("Remind me next year")} <span className="count">{following.length}</span></summary>'));
 assert.ok(page.includes('<details open={highlighted!==undefined}>\n      <summary>{t("My events")} <span className="count">{created.length}</span></summary>'),"My events starts closed, and opens only for a just-created event landing back from the create flow");
 assert.ok(page.includes('<div className="grid">{following.map(f=>remindCard(f))}</div>'));
 assert.ok(page.includes('<details className="mePast"><summary>{t("Recently passed")} ({past.length})</summary>'));
 assert.ok(!page.includes('<details className="mePast"><summary>{t("Past events")}'),"My events has no collapsed Past fold");
 assert.ok(page.includes('{t("Past events")} ({myPast.length})</p>'),"past events show under a plain label (with the group-spacing class when a group precedes it)");
});

// The calendar section is one row per app with its own switch — the single master
// toggle is gone. Copy link and Make a new link stay.
test("calendar section has one toggle per app, no master toggle",()=>{
 const parts=src("../app/me/parts.tsx");
 assert.ok(!parts.includes("calToggle"),"master toggle markup is gone");
 assert.ok(!parts.includes("Sync saved events to my calendar"),"master toggle label is gone");
 assert.ok(parts.includes("APPS.map(app=>{"));
 assert.ok(parts.includes('role="switch" aria-checked={(added||(waiting&&st.clicked===app))&&!off}'),"switch is on for an added, unpaused app — or one waiting for its first fetch");
 assert.ok(parts.includes("disabled={savingApp===app}"),"the switch is never locked: a never-added one can be flipped on");
 assert.ok(parts.includes('JSON.stringify({app,enabled:!nowOff})'));
 assert.ok(parts.includes('t("Paused")'));
 assert.ok(parts.includes('t("Not connected yet")'));
 assert.ok(parts.includes('t("Copy link")'));
 assert.ok(parts.includes('t("Make a new link")'));
 assert.ok(!parts.includes("Everything you save or follow will show up there automatically."));
});

// The section headers and app rows have their own styles; the switch itself is unchanged.
test("collapsible headers and app rows are styled, switch unchanged",()=>{
 const css=src("../app/globals.css");
 assert.ok(css.includes(".meSection>details>summary"));
 assert.ok(css.includes(".meSection>details:not([open])>summary::after"));
 assert.ok(css.includes(".calApp{"));
 assert.ok(css.includes(".calAppInfo"));
 assert.ok(!css.includes(".calToggle"));
 assert.ok(css.includes('.switch[aria-checked="true"]{background:#137a4b}'));
});

// The new strings are translated, like every other user-facing string.
test("per-app toggle strings are translated in ES and RU",()=>{
 for(const s of ["Not connected yet","Paused"]){
  assert.ok(ES[s]?.length,`ES missing: ${s}`);
  assert.ok(RU[s]?.length,`RU missing: ${s}`);
 }
});
