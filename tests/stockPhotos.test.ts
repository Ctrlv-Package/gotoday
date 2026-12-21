import {test} from "node:test";
import assert from "node:assert/strict";
import {pickLibraryPhoto,LIBRARY_PER_TOPIC,libraryTarget} from "../lib/stockPhotos";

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
