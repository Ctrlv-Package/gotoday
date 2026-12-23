import {test} from "node:test";
import assert from "node:assert/strict";
import {TOPICS} from "../lib/stockPhotoData";
import {titleKey} from "../lib/photoTopic";

// Fix C (Dec 23, 2026): the re-decision path re-reads titles against the CURRENT topic list, so every
// topic must be offerable to the AI reader in plain words. The prompt falls back to the Pixabay query
// string for a topic with no description — this pins the invariant that the fallback is never needed:
// a topic added to TOPICS without its plain-words line would be offered to Gemini as a search phrase.
test("every photo topic has a plain-words description for the AI reader",()=>{
 // SHOWS is module-private; the prompt line is what matters — re-derive it the way askGemini does
 // is not possible without the key, so this test pins the source instead: no TOPICS key may be
 // missing from the SHOWS record in lib/photoTopic.ts.
 const src=require("node:fs").readFileSync(new URL("../lib/photoTopic.ts",import.meta.url),"utf8");
 const shows=src.slice(src.indexOf("const SHOWS"),src.indexOf("};",src.indexOf("const SHOWS")));
 for(const t of TOPICS)assert.ok(new RegExp(`\\b${t.key}:`).test(shows),`SHOWS is missing ${t.key}`);
});

test("titleKey: normalizes a title to its decision key",()=>{
 assert.equal(titleKey("Pre Proposal Conference RFP 26-27-02 Streetlight Pole Assessment, Repair, and Maintenance Services"),"pre proposal conference rfp 26 27 02 streetlight pole assessment repair and maintenance services");
 assert.equal(titleKey("Story Time & Crafts!"),"story time and crafts");
 assert.equal(titleKey(""),"");
});
