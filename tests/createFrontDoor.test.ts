import {test} from "node:test";
import assert from "node:assert/strict";
import {CREATE_CHOICES,initialChoice,createdRedirect,highlightCreated} from "../lib/createChoice";
import {isListedInSearch} from "../lib/community";
import {ES,RU} from "../lib/i18n-dict";

// Step 1C: the create-flow front door — the public/private choice comes first, in plain
// words, and creating lands back on My GoToday with the new card on top.

const NEW_STRINGS=[
 "What kind of event is it?",
 "Public event",
 "Listed on GoToday for everyone. Gets a quick automatic check before it appears.",
 "Private event",
 "Only people you send the link to can see it. Guests RSVP right on the page; only you see who replied.",
 "Change",
 "No events yet.",
 "Create a private event",
 "only people with the link can see it.",
 "Your event is live.",
 "Your private event is ready.",
 "Your event is waiting for a quick review.",
];

test("the front door asks the choice first, in plain words — two options, no 'visibility'",()=>{
 assert.deepEqual(CREATE_CHOICES.map(c=>c.id),["public","private"]);
 const all=[...CREATE_CHOICES.flatMap(c=>[c.title,c.desc]),...NEW_STRINGS];
 for(const s of all)assert.ok(!/visibility/i.test(s),`"${s}" must never say visibility`);
 assert.match(CREATE_CHOICES[0].desc,/quick automatic check/);
 assert.match(CREATE_CHOICES[1].desc,/link/);assert.match(CREATE_CHOICES[1].desc,/RSVP/);assert.match(CREATE_CHOICES[1].desc,/only you/);
});

test("every new front-door string is translated (EN/ES/RU)",()=>{
 for(const s of NEW_STRINGS){
  assert.ok(ES[s]&&ES[s]!==s,`missing ES for "${s}"`);
  assert.ok(RU[s]&&RU[s]!==s,`missing RU for "${s}"`);
  assert.ok(!/visibility/i.test(ES[s]),`ES for "${s}" must never say visibility`);
  assert.ok(!/visibility/i.test(RU[s]),`RU for "${s}" must never say visibility`);
 }
});

test("the query string pre-answers the choice; a bare visit asks first",()=>{
 assert.deepEqual(initialChoice("?private=1"),{choice:"private",showChooser:false});
 assert.deepEqual(initialChoice("?type=private"),{choice:"private",showChooser:false});
 assert.deepEqual(initialChoice("?type=public"),{choice:"public",showChooser:false});
 // Repost: skips the chooser from the type default; the stored event's choice replaces it later.
 assert.deepEqual(initialChoice("?from=abc123"),{choice:"public",showChooser:false});
 assert.deepEqual(initialChoice("?from=abc123&type=private"),{choice:"private",showChooser:false});
 assert.deepEqual(initialChoice(""),{choice:null,showChooser:true});
 assert.deepEqual(initialChoice("?foo=bar"),{choice:null,showChooser:true});
});

test("after creating, the creator lands on My GoToday with the new event on top",()=>{
 assert.equal(createdRedirect("https://www.mygotoday.com/e/AbC123xyz"),"/me?created=AbC123xyz");
 assert.equal(createdRedirect("https://www.mygotoday.com/e/AbC123xyz?d=2027-01-09"),"/me?created=AbC123xyz");
 assert.equal(createdRedirect("garbage"),"/me");
 const evs=[{shareToken:"a",title:"A"},{shareToken:"b",title:"B"},{shareToken:"c",title:"C"}];
 const {highlighted,rest}=highlightCreated(evs,"b");
 assert.equal(highlighted?.title,"B");assert.deepEqual(rest.map(e=>e.title),["A","C"]);
 assert.deepEqual(highlightCreated(evs,"zzz"),{rest:evs});
 assert.deepEqual(highlightCreated(evs,null),{rest:evs});
 assert.deepEqual(highlightCreated(evs,undefined),{rest:evs});
});

test("a private event never reaches search, whatever its status",()=>{
 assert.equal(isListedInSearch("private","live"),false);
 assert.equal(isListedInSearch("private","pending"),false);
 assert.equal(isListedInSearch("public","live"),true);
 assert.equal(isListedInSearch("public","pending"),false);
 assert.equal(isListedInSearch("public","rejected"),false);
});
