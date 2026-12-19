import {test} from "node:test";
import assert from "node:assert/strict";
import {discoveryRejection} from "../lib/ingestion/utils";
// Weston Library board, Dec 2026: the discovery filter dropped most adult classes
// (Chair Yoga, Yoga with Carol, Mindfulness, Ageless Grace, English/Spanish Café,
// Citizenship) while Watercolor and Knitting passed. Library sources skip ONLY the
// class/service rules; announcements and meetings still reject.
const ev=(title:string,source="Broward County Library",tags:string[]=[])=>({id:"x",title,date:"2026-12-19",time:"10:00:00",city:"Weston, FL",venue:"Weston Branch Library",desc:"",tags,source} as any);

test("weston library board classes pass the discovery filter", () => {
 for(const t of ["Chair Yoga","Yoga with Carol","Mindfulness and Meditation","Workout Your Brain & Body — Ageless Grace","Practice Conversational English","English Café","Spanish Café","U.S. Citizenship and Naturalization Course","Watercolor Painting Class","Knitting & Crochet Club","Weston Book Club"])
  assert.equal(discoveryRejection(ev(t)),null,t);
});

test("weston library board classes pass even with a Class tag", () => {
 for(const t of ["Chair Yoga","English Café","Spanish Café","U.S. Citizenship and Naturalization Course","Practice Conversational English"])
  assert.equal(discoveryRejection(ev(t,"Broward County Library",["Class"])),null,t);
});

test("library announcements and meetings still reject", () => {
 assert.equal(discoveryRejection(ev("Library Closed for Thanksgiving")),"announcement");
 assert.equal(discoveryRejection(ev("Library Advisory Board Meeting")),"meeting");
});

test("the same classes still reject from a non-library source", () => {
 assert.equal(discoveryRejection(ev("Chair Yoga","City of Weston")),"fitness-class");
 assert.equal(discoveryRejection(ev("English Café","City of Weston",["Class"])),"recurring-instruction");
 assert.equal(discoveryRejection(ev("U.S. Citizenship and Naturalization Course","City of Weston")),"service-or-support");
 assert.equal(discoveryRejection(ev("Practice Conversational English","City of Weston")),"recurring-instruction");
});
