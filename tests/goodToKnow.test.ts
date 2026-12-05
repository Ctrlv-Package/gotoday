import {test} from "node:test";
import assert from "node:assert/strict";
import {extractGoodToKnow} from "../lib/goodToKnow";
import {normalize} from "../lib/ingestion/utils";
import {toFlyerDraft} from "../lib/flyerDraft";
import {translate} from "../lib/i18n";

// What the source states about attending — proof of residency, an ID, an age limit,
// tickets/registration required — comes back as the note; anything else yields null.

// The motivating case (wording as stated for the event, not a quote of the city's page):
// the kids' free activities need Sunrise residency proof; the concert part is open to all.
test("residency: the requirement sentence is kept, the open-to-everyone one is not",()=>{
 const note=extractGoodToKnow("Proof of Sunrise residency is required for children to participate in the free activities (bounce houses, snow slide, Santa photos, hot chocolate, and cookie decorating). The concert, tree lighting, and drone show are open to everyone.");
 assert.equal(note,"Proof of Sunrise residency is required for children to participate in the free activities (bounce houses, snow slide, Santa photos, hot chocolate, and cookie decorating).");
});

test("residency in plain words, and a residents-only line",()=>{
 assert.equal(extractGoodToKnow("Kids' free activities require proof of Sunrise residency."),"Kids' free activities require proof of Sunrise residency.");
 assert.equal(extractGoodToKnow("Photos with Santa are for Sunrise residents only."),"Photos with Santa are for Sunrise residents only.");
});

test("ID, age and registration requirements",()=>{
 assert.equal(extractGoodToKnow("A valid photo ID is required for entry."),"A valid photo ID is required for entry.");
 assert.equal(extractGoodToKnow("Guests must be 21 or older to attend."),"Guests must be 21 or older to attend.");
 assert.equal(extractGoodToKnow("Registration is required. Reserve your spot online."),"Registration is required.");
 assert.equal(extractGoodToKnow("Tickets are required for entry."),"Tickets are required for entry.");
 assert.equal(extractGoodToKnow("Advance registration is required for this workshop."),"Advance registration is required for this workshop.");
});

test("a page that states no requirement yields null",()=>{
 assert.equal(extractGoodToKnow("Join us for live music, food trucks, and a tree lighting ceremony."),null);
 assert.equal(extractGoodToKnow("This event is free and open to everyone."),null);
 assert.equal(extractGoodToKnow("A holiday lighting event at the amphitheater."),null);
 assert.equal(extractGoodToKnow(""),null);
 assert.equal(extractGoodToKnow(null),null);
});

test("a requirement that does NOT apply is not one",()=>{
 assert.equal(extractGoodToKnow("No registration required — just show up."),null);
 assert.equal(extractGoodToKnow("No ID is required."),null);
 assert.equal(extractGoodToKnow("Registration is not required for this event."),null);
 assert.equal(extractGoodToKnow("Tickets are optional and available at the door."),null);
});

test("HTML pages are read as text, and at most two sentences join",()=>{
 const html=`<div><h1>Light up the Holidays</h1><p>Proof of Sunrise residency is required for children to participate in the free activities.</p><p>A valid photo ID is required for entry.</p><p>Join us for live music.</p></div>`;
 assert.equal(extractGoodToKnow(html),"Proof of Sunrise residency is required for children to participate in the free activities. A valid photo ID is required for entry.");
});

test("a very long note is cut at a word boundary",()=>{
 const long="Proof of Sunrise residency is required for children to participate in the free activities, and every child must be accompanied by a parent or guardian who also shows proof of residency, a valid photo ID, and a completed waiver form signed in advance at the community center front desk during regular business hours on weekdays only, with the waiver also available online, at the library, and at the front desk of the leisure services building, please.";
 const note=extractGoodToKnow(long)!;
 assert.ok(note.length<=401&&note.endsWith("…"));
});

test("the note survives ingestion's normalize step",()=>{
 const r=normalize({id:"x",title:"Light up the Holidays",city:"Sunrise, FL",venue:"Sunrise Amphitheater",date:"2026-12-05",time:"17:00",url:"https://example.com",category:"Family",genre:"City Event",desc:"A holiday lighting event.",tags:[],emoji:"🎉",source:"City of Sunrise",goodToKnow:"Proof of Sunrise residency is required for the kids' free activities."} as any);
 assert.equal(r.goodToKnow,"Proof of Sunrise residency is required for the kids' free activities.");
});

test("the flyer draft carries the reader's note",()=>{
 const d=toFlyerDraft({title:"Birthday",date:"2026-12-19",summary:"Party.",goodToKnow:"Guests must be 21 or older to attend."},"2026-12-05");
 assert.equal(d.goodToKnow,"Guests must be 21 or older to attend.");
});

test("the callout heading translates",()=>{
 assert.equal(translate("es","Good to know"),"Conviene saber");
 assert.equal(translate("ru","Good to know"),"Полезно знать");
 assert.equal(translate("en","Good to know"),"Good to know");
});
