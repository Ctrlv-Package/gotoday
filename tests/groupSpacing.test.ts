import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const src=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");

// My events groups: a group label that follows another group ("Past events"
// after "Repeats every year") needs a clear gap above it, or it reads as a
// caption of the card above instead of a header for the group below. The
// first group's label keeps the plain spacing under the section header.

// The spacing class must give a real top gap (a clear section gap, matching
// the site's ~22-26px section rhythm), not a token value.
test("meGroupLabel gives the group label a clear gap above it",()=>{
 const css=src("../app/globals.css");
 const m=css.match(/\.meGroupLabel\{([^}]*)\}/);
 assert.ok(m,".meGroupLabel is defined in globals.css");
 const top=m[1].match(/margin:\s*(\d+)px/);
 assert.ok(top,".meGroupLabel sets a top margin");
 assert.ok(Number(top[1])>=20,`top gap is a real gap, got ${top[1]}px`);
 assert.ok(m[1].includes("0 8px")||/margin:[^;]*8px/.test(m[1]),"bottom margin stays 8px like .muted");
});

// "Past events" gets the spacing class exactly when a group renders above it
// (upcoming one-time events, or the repeats group), and stays plain .muted
// when it is the first group on the page.
test("Past events label is spaced only when a group precedes it",()=>{
 const page=src("../app/me/page.tsx");
 const line=page.split("\n").find(l=>l.includes('t("Past events")'));
 assert.ok(line,"the Past events label is rendered");
 assert.ok(line.includes('upcomingOnce.length>0||repeats.length>0?"muted meGroupLabel":"muted"'),
  "Past events uses meGroupLabel when upcomingOnce or repeats precede it, plain muted otherwise");
});

// Same rule for "Repeats every year": spaced when the unlabeled upcoming
// one-time grid precedes it, plain when it is the first group.
test("Repeats every year label is spaced only when upcoming events precede it",()=>{
 const page=src("../app/me/page.tsx");
 const line=page.split("\n").find(l=>l.includes('t("Repeats every year")'));
 assert.ok(line,"the Repeats every year label is rendered");
 assert.ok(line.includes('upcomingOnce.length>0?"muted meGroupLabel":"muted"'),
  "Repeats every year uses meGroupLabel when upcomingOnce precedes it, plain muted otherwise");
});

// The fix is spacing only: labels, counts, grids and Manage/Repost are untouched.
test("group labels, counts and buttons are unchanged",()=>{
 const page=src("../app/me/page.tsx");
 assert.ok(page.includes('{t("Repeats every year")} ({repeats.length})'),"repeats label text and count unchanged");
 assert.ok(page.includes('{t("Past events")} ({myPast.length})'),"past label text and count unchanged");
 assert.ok(page.includes('{repeats.map(c=>myCard(c,false))}'),"repeats cards keep Manage");
 assert.ok(page.includes('{myPast.map(c=>myCard(c,true))}'),"past cards keep Repost");
 assert.ok(page.includes('{upcomingOnce.map(c=>myCard(c,false))}'),"upcoming one-time events stay in the main grid above the groups");
});
