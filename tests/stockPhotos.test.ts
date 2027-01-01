import {test} from "node:test";
import assert from "node:assert/strict";
import {pickLibraryPhoto,pickLibraryPhotoWithSource,pickTopic,relatedTopic,resolvePhotoTopic,missingFallback,needsRedecision,needsTopicRedecision,unsettledKeys,fillOrder,LIBRARY_PER_TOPIC,libraryTarget,TOPICS} from "../lib/stockPhotos";

// The library photo pick, without a database: topic → /img/ URLs.
const lib=(o:Record<string,string[]>)=>new Map(Object.entries(o));
const story=lib({storytime:["/img/s1","/img/s2"],kids:["/img/k1","/img/k2"],baby:["/img/b1","/img/b2"],reading:["/img/r1"],crafts:["/img/c1"]});

test("no avoid: the title's seed pick from its own topic, stable across calls",()=>{
 const a=pickLibraryPhoto("storytime","All Ages Story Time",undefined,story);
 assert.ok(["/img/s1","/img/s2"].includes(a));
 assert.equal(pickLibraryPhoto("storytime","All Ages Story Time",undefined,story),a);
});

test("an avoided seed pick moves to the next photo in the topic",()=>{
 const first=pickLibraryPhoto("storytime","All Ages Story Time",undefined,story);
 const second=pickLibraryPhoto("storytime","All Ages Story Time",new Set([first]),story);
 assert.notEqual(second,first);
 assert.ok(["/img/s1","/img/s2"].includes(second));
});

test("a used-up topic borrows from the NEXT topic, not a repeat",()=>{
 const p=pickLibraryPhoto("storytime","All Ages Story Time",new Set(["/img/s1","/img/s2"]),story);
 assert.ok(["/img/k1","/img/k2","/img/b1","/img/b2"].includes(p));
});

test("the NEXT walk does not cycle kids<->baby: a used-up chain repeats its own photo, never an unrelated one",()=>{
 // storytime + kids + baby all used: the old code cycled kids<->baby and then borrowed
 // a photo from any topic (reading, crafts) — a wrong picture for a storytime event.
 // The pick now repeats the title's own topic instead: a duplicate of the right photo
 // beats a wrong one, and a wrong picture is worse than no picture.
 const used=new Set(["/img/s1","/img/s2","/img/k1","/img/k2","/img/b1","/img/b2"]);
 const p=pickLibraryPhoto("storytime","All Ages Story Time",used,story);
 assert.ok(["/img/s1","/img/s2"].includes(p));
});

test("a whole library used up repeats the title's own pick (unavoidable)",()=>{
 const used=new Set(["/img/s1","/img/s2","/img/k1","/img/k2","/img/b1","/img/b2","/img/r1","/img/c1"]);
 const p=pickLibraryPhoto("storytime","All Ages Story Time",used,story);
 assert.ok(["/img/s1","/img/s2"].includes(p));
});

test("an empty topic falls through to its NEXT topic",()=>{
 const p=pickLibraryPhoto("reading","Book Club",undefined,lib({reading:[],storytime:["/img/s1"]}));
 assert.equal(p,"/img/s1");
});

// The library target: 12 photos per event type, 24 for busy types — so two events
// of the same type share a photo about 1 time in 12 instead of 1 in 6 (the
// Galuppis/Frozen collision). Both fill paths (buildLibrary, libraryPlan) use it.
test("the library target is 12 photos per type",()=>{
 assert.equal(LIBRARY_PER_TOPIC,12);
 assert.equal(libraryTarget("concert"),12);
});

test("busy types get double: 24 photos",()=>{
 assert.equal(libraryTarget("storytime"),24);
 assert.equal(libraryTarget("food"),24);
 assert.equal(libraryTarget("kids"),24);
});

test("a topic below its target still gets filled: 8 photos toward 12, 12 toward 24",()=>{
 // The fill filter is `have < target`, so these are still under target…
 assert.ok(8<libraryTarget("concert"));
 assert.ok(12<libraryTarget("storytime"));
 // …while a topic at its target is not filled again.
 assert.ok(!(12<libraryTarget("concert")));
 assert.ok(!(24<libraryTarget("storytime")));
});

// The weak-match gate: the NEXT walk goes at most one hop from the decided topic.
// A library program must not end up with a baby photo (library→reading→storytime→
// kids→baby is four hops), and a community meeting must not end up with a
// block-party photo (community→festival→blockparty is two). The old code walked
// up to 12 hops and returned those wrong photos; the gate returns nothing instead
// and the card shows its "photo coming" note.
test("a four-hop borrow is not made: an empty library topic gets no baby photo",()=>{
 assert.equal(pickLibraryPhoto("library","Library Board Meeting",undefined,lib({baby:["/img/b1"]})),"");
});

test("a two-hop borrow is not made: an empty community topic gets no block-party photo",()=>{
 assert.equal(pickLibraryPhoto("community","Neighborhood Meeting",undefined,lib({blockparty:["/img/bp1"]})),"");
});

test("a one-hop borrow still works: an empty health topic borrows from community",()=>{
 assert.equal(pickLibraryPhoto("health","Free Health Screening",undefined,lib({community:["/img/c1"]})),"/img/c1");
});

// The dual no-fit gate (pickTopic): when neither reading found a real subject —
// the AI reader said "none" (or hasn't read the title yet) and the keyword rules
// fell through to the "community" catch-all — pickTopic still says "" (that is
// the exact-topic signal, and these tests pin it). But "" is no longer the end
// of the story: stockPicture then tries a curated related topic
// (resolvePhotoTopic), so a theatre character meet still gets a theatre photo
// and a civic meeting still gets a civic one — never a blind grab, and an event
// with no related photo at all goes on the missing-photo list instead of
// getting a random picture. (Dec 21, 2026 correction: every event gets a
// photo, no exceptions — "no photo beats a wrong photo" was the wrong trade.)
const board={title:"Quarterly Board Meeting",desc:"",tags:[],source:"City of Sunrise",venue:"City Hall"};
test("pickTopic: AI none + keyword fall-through to community → no topic",()=>{
 assert.equal(pickTopic(board,"none"),"");
});

test("pickTopic: AI undecided + keyword fall-through to community → no topic",()=>{
 assert.equal(pickTopic(board,undefined),"");
});

test("pickTopic: an explicit AI choice of community is respected",()=>{
 assert.equal(pickTopic({title:"Neighborhood Gathering",desc:"",tags:[],source:"City of Sunrise",venue:"City Hall"},"community"),"community");
});

test("pickTopic: AI none + a keyword real match → the keyword topic",()=>{
 assert.equal(pickTopic({title:"Chess Club",desc:"",tags:[],source:"City of Weston",venue:"Weston Branch"},"none"),"chess");
});

test("pickTopic: a real AI topic wins",()=>{
 assert.equal(pickTopic({title:"Yoga in the Park",desc:"",tags:[],source:"City of Weston",venue:"Esplanade Park"},"yoga"),"yoga");
});

test("pickTopic: the kid swap still rescues an unclassified kids event",()=>{
 assert.equal(pickTopic({title:"Saturday Club",desc:"Ages 5-10",tags:[],source:"City of Weston",venue:"Community Center"},"none"),"kids");
});

// The corrected rule (Dec 21, 2026): every event gets a photo, no exceptions.
// A civic proceeding names its topic outright — a city RFP conference is a
// civic meeting, and its picture is a civic (city-hall) photo once the
// library has one.
test("pickTopic: a civic proceeding names its topic",()=>{
 assert.equal(pickTopic({title:"Pre Proposal Conference RFP 26-27-02 Streetlight Pole Assessment, Repair, and Maintenance Services",desc:"",tags:[],source:"City of Hallandale Beach",venue:"City of Hallandale Beach"},"none"),"civic");
});

// The curated related topic: a theatre venue names theatre for a character
// meet, a city government holding a meeting names civic — each an explicit,
// genuine match, never whatever topic happens to have photos.
test("relatedTopic: a theatre venue names theatre for a character meet",()=>{
 assert.equal(relatedTopic({title:"Meet Violet Beauregarde",source:"Slow Burn Theatre Company · Instagram",venue:"Slow Burn Theatre Company"}),"theater");
});

test("relatedTopic: a city board meeting names civic",()=>{
 assert.equal(relatedTopic({title:"Quarterly Board Meeting",source:"City of Sunrise",venue:"City Hall"}),"civic");
});

test("relatedTopic: no signal, no related topic",()=>{
 assert.equal(relatedTopic({title:"Neighborhood Gathering",source:"City of Sunrise",venue:"City Hall"}),"");
});

test("resolvePhotoTopic: exact, related, none",()=>{
 assert.deepEqual(resolvePhotoTopic({title:"Chess Club",desc:"",tags:[],source:"City of Weston",venue:"Weston Branch"},"none"),{topic:"chess",kind:"exact"});
 assert.deepEqual(resolvePhotoTopic({title:"Meet Violet Beauregarde",desc:"",tags:[],source:"Slow Burn Theatre Company · Instagram",venue:"Slow Burn Theatre Company"},"none"),{topic:"theater",kind:"related"});
 assert.deepEqual(resolvePhotoTopic({title:"Neighborhood Gathering",desc:"",tags:[],source:"City of Sunrise",venue:"City Hall"},"none"),{topic:"",kind:"none"});
});

// An empty civic topic borrows its meeting photo (one hop), not a random one.
test("an empty civic topic borrows a meeting photo, not a random one",()=>{
 assert.equal(pickLibraryPhoto("civic","Pre Proposal Conference",undefined,lib({career:["/img/m1"],community:["/img/c1"]})),"/img/m1");
});

// Proof events: neither ends up with an empty image when the library has a
// related photo. The RFP conference is civic (exact); until civic photos
// arrive on the next ingest it borrows a meeting photo, and that borrow is
// logged so civic gets filled. The character meet is theatre (related, from
// its venue) and gets a theatre photo.
test("proof: the RFP conference resolves to a meeting photo, logged as borrowed",()=>{
 const e={title:"Pre Proposal Conference RFP 26-27-02 Streetlight Pole Assessment, Repair, and Maintenance Services",desc:"",tags:[],source:"City of Hallandale Beach",venue:"City of Hallandale Beach"};
 const r=resolvePhotoTopic(e,"none");
 assert.deepEqual(r,{topic:"civic",kind:"exact"});
 const {photo,from}=pickLibraryPhotoWithSource(r.topic,`${e.title}\n${e.venue}`,undefined,lib({career:["/img/m1","/img/m2"]}));
 assert.equal(from,"career");
 assert.ok(photo.startsWith("/img/"));
 assert.equal(missingFallback(r.kind,from,r.topic,photo),"borrowed:career");
});

test("proof: the theatre character meet resolves to a theatre photo",()=>{
 const e={title:"Meet Violet Beauregarde",desc:"",tags:[],source:"Slow Burn Theatre Company · Instagram",venue:"Slow Burn Theatre Company"};
 const r=resolvePhotoTopic(e,"none");
 assert.deepEqual(r,{topic:"theater",kind:"related"});
 const {photo,from}=pickLibraryPhotoWithSource(r.topic,`${e.title}\n${e.venue}`,undefined,lib({theater:["/img/t1","/img/t2"]}));
 assert.equal(from,"theater");
 assert.ok(photo.startsWith("/img/"));
 assert.equal(missingFallback(r.kind,from,r.topic,photo),"related:theater");
});

// The missing-photo log only records what is actually missing: an exact
// topic's own photo logs nothing; a related photo, a borrowed parent photo,
// and no photo at all all log how the card was covered.
test("missingFallback: exact own photo logs nothing; the rest log how it was covered",()=>{
 assert.equal(missingFallback("exact","theater","theater","/img/t1"),null);
 assert.equal(missingFallback("related","theater","theater","/img/t1"),"related:theater");
 assert.equal(missingFallback("exact","career","civic","/img/m1"),"borrowed:career");
 assert.equal(missingFallback("exact","civic","civic",""),"none");
 assert.equal(missingFallback("none","","",""),"none");
});

// Fix C (Dec 23, 2026): a wrong AI decision sticks forever — decidePending only reads titles not yet
// in photo_topics. The RFP conference is the case: read as "career" before "civic" existed, the AI
// choice wins over the keyword rules, so the card keeps the career (whiteboard) photo and civic is
// never even logged as wanted. These tests pin the mechanism the re-decision path corrects.
const rfp={title:"Pre Proposal Conference RFP 26-27-02 Streetlight Pole Assessment, Repair, and Maintenance Services",desc:"",tags:[],source:"City of Hallandale Beach",venue:"City of Hallandale Beach"};
test("pin: an AI 'career' decision wins over the keyword 'civic' reading",()=>{
 assert.equal(pickTopic(rfp,"career"),"career");
 assert.deepEqual(resolvePhotoTopic(rfp,"career"),{topic:"career",kind:"exact"});
 assert.equal(pickTopic(rfp,"none"),"civic");
});

test("needsRedecision: a borrowed photo the keywords disagree with is suspect",()=>{
 // RFP read as career, career library empty, card borrows community — keywords say civic.
 assert.equal(needsRedecision("career","community","civic"),true);
 // Own photo: no borrow, nothing to correct.
 assert.equal(needsRedecision("career","career","civic"),false);
 // Borrowed, but the borrowed photo already is the keyword topic's (kids' Christmas → Christmas).
 assert.equal(needsRedecision("kidschristmas","christmas","christmas"),false);
 // Borrowed, but the decision agrees with the keywords (thin library, not a wrong decision).
 assert.equal(needsRedecision("christmas","festival","christmas"),false);
 // No photo at all (borrow found nothing): the missing-photo log, not a re-read, is the fix.
 assert.equal(needsRedecision("civic","civic","civic"),false);
});

test("needsTopicRedecision: keywords place it in the new topic, the AI decided otherwise",()=>{
 assert.equal(needsTopicRedecision("career","civic","civic"),true);
 assert.equal(needsTopicRedecision("civic","civic","civic"),false);
 assert.equal(needsTopicRedecision(undefined,"civic","civic"),false);
 assert.equal(needsTopicRedecision("career","community","civic"),false);
 assert.equal(needsTopicRedecision("community","civic","civic"),true);
});

// The civic Pixabay query has to be fillable: its tag filter must accept the tags Pixabay actually
// puts on city-hall / government photos, or buildLibrary would find hits and drop every one.
test("civic: the tag filter accepts real Pixabay city-hall tags",()=>{
 const civic=TOPICS.find(t=>t.key==="civic")!;
 assert.ok(civic.q.length>0);
 for(const tags of ["city hall government building","city hall council meeting","town hall municipal","conference meeting office"])
  assert.ok(civic.must.test(tags),`civic must accept: ${tags}`);
});

test("fillOrder: wanted first, then emptiest first, stable in TOPICS order within ties",()=>{
 const counts=new Map([["a",0],["b",11],["c",0],["d",5],["e",11]]);
 assert.deepEqual(fillOrder(["a","b","c","d","e"],counts,new Set()),["a","c","d","b","e"]);
 assert.deepEqual(fillOrder(["a","b","c","d","e"],counts,new Set(["d"])),["d","a","c","b","e"]);
 assert.deepEqual(fillOrder(["a","b","c","d","e"],counts,new Set(["b","d"])),["d","b","a","c","e"]);
 assert.deepEqual(fillOrder([],counts,new Set()),[]);
});

test("unsettledKeys: a title re-read once with the same answer is never auto-re-read again",()=>{
 const settled=new Map([["story time","storytime"],["chess club","chess"]]);
 const decisions=new Map([["story time","storytime"],["chess club","games"],["pumpkin fest","pumpkin"]]);
 // "story time" settled as storytime and still decided storytime: out — reading it again loops.
 // "chess club" settled as chess but now decided games: the decision moved, so it's back in.
 // "pumpkin fest" was never settled: in.
 assert.deepEqual(unsettledKeys(["story time","chess club","pumpkin fest"],settled,decisions),["chess club","pumpkin fest"]);
 assert.deepEqual(unsettledKeys([],settled,decisions),[]);
 assert.deepEqual(unsettledKeys(["story time"],new Map(),decisions),["story time"]);
});
