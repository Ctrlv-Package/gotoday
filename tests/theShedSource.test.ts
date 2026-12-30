import {test} from "node:test";
import assert from "node:assert/strict";
import {SEED_SOURCES} from "../lib/ingestion/registry";
import {PLATFORMS} from "../lib/ingestion/platforms";

// The Shed (added Dec 2026): its program page lists the venue's productions in
// plain text, theater and gallery alike, each under /program/<id>-<slug>.
// Virgil Abloh: The Codes was missing from GoToday because no configured
// source covered it — The Shed's theater productions arrive via Ticketmaster,
// but its gallery exhibitions sell through theshed.org, which wasn't a
// source. The webpage platform is built for exactly this kind of page.
test("The Shed is a webpage seed with the venue program page",()=>{
 const c=SEED_SOURCES.find(s=>s.name==="The Shed");
 assert.ok(c,"no registry source for The Shed");
 assert.equal(c.platform,"webpage");
 assert.ok(PLATFORMS[c.platform],`"${c.platform}" is not a known platform`);
 assert.equal(c.params.url,"https://www.theshed.org/program");
 assert.equal(c.params.city,"New York, NY");
 assert.equal(c.params.venue,"The Shed");
 assert.equal(c.params.address,"545 W 30th St, New York, NY 10001");
 assert.equal(c.source_type,"venue");
 assert.equal(c.url,"https://www.theshed.org/program");
 assert.equal(c.region,"nyc");
});
