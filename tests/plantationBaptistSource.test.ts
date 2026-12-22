import {test} from "node:test";
import assert from "node:assert/strict";
import {SEED_SOURCES} from "../lib/ingestion/registry";
import {PLATFORMS} from "../lib/ingestion/platforms";

// Plantation Baptist Church (added Dec 2026): its events page lists the church's
// gatherings in plain text, including the annual Christmas Lights in the Acres.
// That event was missing from GoToday because no configured source covered it —
// the city calendar only lists city-run events, and the accounts that promoted
// it (@thebrowardscene, @todowithkidsmiami, the event's own pages) aren't sources.
// The webpage platform is built for exactly this kind of page.
test("Plantation Baptist Church is a webpage seed with the church events page",()=>{
 const c=SEED_SOURCES.find(s=>s.name==="Plantation Baptist Church");
 assert.ok(c,"no registry source for Plantation Baptist Church");
 assert.equal(c.platform,"webpage");
 assert.ok(PLATFORMS[c.platform],`"${c.platform}" is not a known platform`);
 assert.equal(c.params.url,"https://www.plantationbaptist.org/events");
 assert.equal(c.params.city,"Plantation, FL");
 assert.equal(c.params.venue,"Plantation Baptist Church");
 assert.equal(c.params.address,"11700 NW 28th Ct, Plantation, FL 33323");
 assert.equal(c.source_type,"venue");
 assert.equal(c.url,"https://www.plantationbaptist.org/events");
 assert.equal(c.region,"broward");
});
