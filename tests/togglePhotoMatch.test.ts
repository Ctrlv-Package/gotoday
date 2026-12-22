import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {topicFor,pickLibraryPhoto} from "../lib/stockPhotos";
import {calWaiting} from "../lib/time";
import {ES,RU} from "../lib/i18n-dict";

const src=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");

// ---- Item 1: the toggle is the only way to add; the prompt asks first ----

// No "Add to <App>" button survives anywhere in the calendar section: the switch
// is the only way to add, for every app, not just Outlook.
test("no Add buttons anywhere in the calendar section",()=>{
 const parts=src("../app/me/parts.tsx");
 assert.ok(!parts.includes('{!off&&!connected&&<a className="btn ghost small"'),"the Add button anchor is gone");
 assert.ok(!parts.includes('onClick={()=>clicked(app)}>{addLabel(app)}</a>'),"no button calls the add flow directly");
 assert.ok(parts.includes("setPromptApp(app)"),"flipping a never-added switch on asks first");
 assert.ok(parts.includes('className="promptOverlay"'),"the prompt overlay is rendered");
 assert.ok(parts.includes('role="dialog"'),"the prompt is a dialog");
 assert.ok(parts.includes('t("Cancel")'),"the prompt has Cancel");
 assert.ok(parts.includes("onClick={()=>confirmAdd(promptApp)}"),"only the prompt's Add opens the provider's page");
 assert.ok(parts.includes('window.open(url,"_blank","noreferrer")'),"confirming opens Google/Outlook in a new tab");
 assert.ok(parts.includes("window.location.href=url"),"confirming opens Apple the same way");
 assert.ok(parts.includes("JSON.stringify({clicked:app})"),"confirming records the tap");
 assert.ok(parts.includes("JSON.stringify({clicked:null})"),"flipping off while waiting still cancels immediately");
 assert.ok(parts.includes('aria-checked={(added||(waiting&&st.clicked===app))&&!off}'),"the switch formula is unchanged");
 assert.ok(parts.includes('t("Paused")'),"pause/resume for connected apps is untouched");
 assert.ok(parts.includes('t("Copy link")')&&parts.includes('t("Make a new link")'),"Copy link / Make a new link stay");
});

// The waiting window is 15 minutes for every app: a tap that never turns into a
// subscription must not sit on for hours.
test("calWaiting: 15 minutes for every app, then back off",()=>{
 const now=new Date("2026-12-19T12:00:00.000Z").getTime();
 const at=(minAgo:number)=>new Date(now-minAgo*60e3).toISOString();
 for(const app of ["Google Calendar","Apple Calendar","Outlook"]){
  assert.equal(calWaiting(app,at(1),[],[],now),true,`${app} waits just after the tap`);
  assert.equal(calWaiting(app,at(14),[],[],now),true,`${app} still waits at 14 minutes`);
  assert.equal(calWaiting(app,at(16),[],[],now),false,`${app} is back off at 16 minutes`);
  assert.equal(calWaiting(app,at(360),[],[],now),false,`${app} is back off at 6 hours`);
 }
});

// ---- Item 2: the subject beats the venue, and no photo beats a wrong photo ----

const dod={title:"Day of the Dead",
 desc:"Vibrant, family-friendly event celebrating the lives and memories of loved ones through music, art, culture, and festive experiences along the New River.",
 tags:["Free","Kids","Family","Outdoor"],source:"Downtown Fort Lauderdale · Instagram",venue:"Esplanade Park"};

// The Day of the Dead title used to fall through to its venue — "Esplanade Park"
// matched the nature rule, so the /me card showed a park path. The title's subject
// wins now, with the full description, with no description, and with no tags at all.
test("topicFor: Day of the Dead is dayofdead, not the venue's nature",()=>{
 assert.equal(topicFor(dod),"dayofdead");
 assert.equal(topicFor({...dod,desc:""}),"dayofdead");
 assert.equal(topicFor({...dod,desc:"",tags:[]}),"dayofdead");
 assert.equal(topicFor({...dod,title:"Día de los Muertos"}),"dayofdead");
});

// The good match is untouched: Weston Dog Fest still resolves to pets, so its
// husky photo stays.
test("topicFor: Weston Dog Fest is still pets",()=>{
 assert.equal(topicFor({title:"Weston Dog Fest",desc:"Dogs!",tags:["Free","Family"],source:"City of Weston",venue:"Weston Town Center"}),"pets");
});

// The venue fallback still works for events with no subject of their own.
test("topicFor: a subject-less park event still falls back to nature",()=>{
 assert.equal(topicFor({title:"Morning Walk",desc:"A walk in the park.",tags:["Free"],source:"City of Weston",venue:"Esplanade Park"}),"nature");
});

// The three named-subject topics that used to carry a never-matching /$^/ regex now
// match from text. Diwali loses the title race to culture (whose rule names it and
// comes first) and wine tasting loses it to food (via "tasting") — but their own
// regexes are real now, so named() accepts the AI reader's decision for them
// instead of discarding it and falling back to the venue.
test("dayofdead, diwali and winetasting have real keyword regexes",()=>{
 const data=src("../lib/stockPhotoData.ts");
 assert.ok(data.includes('T("dayofdead",/\\b(day of the dead|d[ií]a de (los )?muertos)\\b/i'),"dayofdead matches its name");
 assert.ok(data.includes('T("diwali",/\\bdiwali\\b/i'),"diwali matches its name");
 assert.ok(data.includes('T("winetasting",/\\bwine tasting\\b/i'),"wine tasting matches its name");
 assert.ok(!data.includes('T("dayofdead",/$^/'),"no never-matching regex left for dayofdead");
});

// A named subject with no photo in the library gets nothing: the shared path
// returns "" instead of walking to an unrelated type, and the card shows its
// "photo coming" note. A generic type still borrows from its related types.
test("stockPicture: a specific subject with no photos returns nothing",()=>{
 const photos=src("../lib/stockPhotos.ts");
 const guard=photos.indexOf("if(SPECIFIC.has(topic)&&!(by.get(topic)||[]).length){");
 assert.ok(guard>=0,"specific-topic guard exists");
 assert.ok(photos.slice(guard,guard+300).includes('return "";'),"specific topics with an empty library return nothing");
 assert.ok(photos.includes("SPECIFIC.has(topic)"),"the guard uses the SPECIFIC set");
});

// The borrow-any fallback is gone from pickLibraryPhoto: with only unrelated
// topics in the library, Day of the Dead gets nothing — not a park path, not
// dancers.
test("pickLibraryPhoto: no borrowing from an unrelated topic",()=>{
 const unrelated=new Map<string,string[]>([["nature",["/img/nature1"]],["dance",["/img/dance1"]],["pets",["/img/dog1"]]]);
 assert.equal(pickLibraryPhoto("dayofdead","Day of the Dead",undefined,unrelated),"");
 assert.equal(pickLibraryPhoto("dayofdead","Day of the Dead",new Set(["/img/nature1"]),unrelated),"");
 assert.equal(pickLibraryPhoto("dayofdead","Day of the Dead",undefined,new Map()),"");
});

// Borrowing from a related type still works: dayofdead's NEXT chain reaches
// culture, so a culture photo is used when one exists.
test("pickLibraryPhoto: related-topic borrowing still works",()=>{
 const by=new Map<string,string[]>([["culture",["/img/culture1"]],["nature",["/img/nature1"]]]);
 assert.equal(pickLibraryPhoto("dayofdead","Day of the Dead",undefined,by),"/img/culture1");
});

// When a topic's own photos are all used on the page, it repeats the topic's own
// pick — a duplicate of the right photo — never a random topic's photo.
test("pickLibraryPhoto: a used-up topic repeats its own photo, never a random one",()=>{
 const by=new Map<string,string[]>([["pets",["/img/dog1","/img/dog2"]]]);
 const p=pickLibraryPhoto("pets","Weston Dog Fest",new Set(["/img/dog1","/img/dog2"]),by);
 assert.ok(p==="/img/dog1"||p==="/img/dog2","duplicate of the right photo");
});

// ---- Item 3: My events splits into labeled groups ----

// Inside the expanded My events section, the three groups are all visible at once:
// upcoming one-time events in the main grid, then "Repeats every year" (Manage),
// then "Past events" (Repost). Upcoming one-time events fit neither label, so they
// stay in the main grid above the two labeled groups, with Manage.
test("My events: repeats and past events are labeled groups under the upcoming grid",()=>{
 const page=src("../app/me/page.tsx");
 assert.ok(page.includes('const isRepeating=(c:any)=>!!(c.repeat&&c.repeat.kind&&c.repeat.kind!=="none")'),"a repeating event is repeat.kind set and not none");
 assert.ok(page.includes('const repeats=rest.filter(isRepeating)'),"repeats are their own group");
 assert.ok(page.includes('const upcomingOnce=rest.filter(c=>!isPast(c)&&!isRepeating(c))'),"upcoming one-time events are their own group");
 assert.ok(page.includes('{t("Repeats every year")} ({repeats.length})</p>'),"the repeats group is labeled");
 assert.ok(page.includes('{t("Past events")} ({myPast.length})</p>'),"the past group is labeled");
 assert.ok(page.indexOf("{upcomingOnce.map(c=>myCard(c,false))}")<page.indexOf('{t("Repeats every year")}'),"the upcoming grid comes first");
 assert.ok(page.indexOf('{t("Repeats every year")}')<page.indexOf('{t("Past events")}'),"repeats come before past events");
 assert.ok(page.includes("{repeats.map(c=>myCard(c,false))}"),"repeats keep Manage");
 assert.ok(page.includes("{myPast.map(c=>myCard(c,true))}"),"past events keep Repost");
 assert.ok(!page.includes('{t("No upcoming events.")}'),"no empty-state line under the groups");
 assert.ok(!page.includes('<details className="mePast"><summary>{t("Past events")}'),"the groups are plain labels, not collapsed folds");
 assert.equal(ES["Repeats every year"],"Se repite cada año");
 assert.equal(RU["Repeats every year"],"Повторяется каждый год");
});
