import {test} from "node:test";
import assert from "node:assert/strict";
import {SEED_SOURCES} from "../lib/ingestion/registry";
import {PLATFORMS} from "../lib/ingestion/platforms";

// Coverage fix, Part 1 (Dec 2026): AllEvents city weekend pages + holiday lights
// guides as webpage seeds — the second net for organized events the town
// calendars miss (e.g. Davie's Lighting of the Greens, Dec 2026, announced via
// newsflash/standalone page, never on the calendar RSS). Seed-list-only: the
// webpage reader already extracts multiple dated events from server-rendered
// list pages. All slugs were verified live Dec 24, 2026.
const ALLEVENTS_URL=/^https:\/\/allevents\.in\/[a-z0-9-]+\/this-weekend$/;

test("AllEvents seeds: one webpage seed per East Coast metro, canonical slugs",()=>{
 const all=SEED_SOURCES.filter(s=>s.name.startsWith("AllEvents "));
 assert.equal(all.length,77,`expected 77 AllEvents seeds, got ${all.length}`);
 const names=new Set(all.map(s=>s.name));
 assert.equal(names.size,all.length,"AllEvents seed names must be unique");
 for(const c of all){
  assert.equal(c.platform,"webpage",`${c.name} must use the webpage platform`);
  assert.ok(PLATFORMS[c.platform],`"${c.platform}" is not a known platform`);
  assert.match(c.params.url,ALLEVENTS_URL,`${c.name} url must be an AllEvents this-weekend page`);
  assert.equal(c.url,c.params.url,`${c.name} url must match params.url`);
  assert.match(c.params.city,/^[A-Za-z .'-]+, (FL|GA|NC|SC|DC|MD|VA|DE|PA|NJ|NY|CT|RI|MA|NH|ME|VT)$/,`${c.name} needs a "City, ST" param`);
  assert.equal(c.params.venue,"AllEvents",`${c.name} venue fallback must be AllEvents`);
  assert.equal(c.source_type,"local-aggregator",`${c.name} is a third-party aggregator`);
  assert.equal(c.priority,70,`${c.name} is an aggregator, not an official source`);
  assert.ok(c.region,`${c.name} needs a region`);
 }
 // Panhandle sources run on Central time, like their Ticketmaster entries.
 for(const n of["AllEvents Pensacola","AllEvents Panama City"]){
  assert.equal(SEED_SOURCES.find(s=>s.name===n)?.timezone,"America/Chicago",`${n} must be America/Chicago`);
 }
 // The two Wilmingtons are different cities and must not collide on name.
 assert.ok(SEED_SOURCES.find(s=>s.name==="AllEvents Wilmington NC"),"missing AllEvents Wilmington NC");
 assert.ok(SEED_SOURCES.find(s=>s.name==="AllEvents Wilmington DE"),"missing AllEvents Wilmington DE");
});

test("lights guides: Noelly, FundayFinder, Mommy Poppins are webpage seeds",()=>{
 const guides=[
  ["Noelly Christmas Lights","https://noelly.app/christmas-lights/miami","Noelly"],
  ["FundayFinder Holiday Lights","https://www.fundayfinder.com/best/holiday-lights","FundayFinder"],
  ["Mommy Poppins Holiday Lights","https://mommypoppins.com/miami-south-florida-kids/christmashanukkah/best-holiday-lights-drive-thru-light-shows-christmas-light-displays","Mommy Poppins"],
 ] as const;
 for(const [name,url,venue] of guides){
  const c=SEED_SOURCES.find(s=>s.name===name);
  assert.ok(c,`no registry source for ${name}`);
  assert.equal(c.platform,"webpage");
  assert.ok(PLATFORMS[c.platform],`"${c.platform}" is not a known platform`);
  assert.equal(c.params.url,url);
  assert.equal(c.url,url);
  assert.equal(c.params.venue,venue);
  assert.equal(c.source_type,"local-aggregator");
  assert.equal(c.priority,70);
  assert.equal(c.region,"south-florida",`${name} is a South Florida regional guide`);
 }
});

test("skipped AllEvents slugs are not seeded",()=>{
 const urls=SEED_SOURCES.map(s=>s.url||"");
 const names=SEED_SOURCES.map(s=>s.name);
 // Erie has no AllEvents page (/erie/ and /erie-pa/ both 404).
 assert.ok(!urls.some(u=>u.includes("allevents.in/erie")), "Erie must not be seeded — no AllEvents page");
 // Cape Cod has no page (Hyannis covers the metro); Long Island, White Plains and
 // New London self-redirect-loop and are unreadable by the server reader.
 for(const slug of["cape-cod","long-island","white-plains","new-london"]){
  assert.ok(!urls.some(u=>u.includes(`allevents.in/${slug}/`)),`${slug} must not be seeded`);
 }
 // The /treasure-coast/ slug resolves to Treasure Island, FL — the metro is
 // covered by Port St. Lucie instead.
 assert.ok(!urls.some(u=>u.includes("allevents.in/treasure-coast/")),"treasure-coast must not be seeded");
 assert.ok(urls.some(u=>u==="https://allevents.in/port-st-lucie/this-weekend"),"Port St. Lucie must cover the Treasure Coast");
 // Columbia, SC lives at the bare slug (/columbia-sc/ 404s); the bare slug was
 // verified to show Columbia, SC events.
 assert.ok(urls.some(u=>u==="https://allevents.in/columbia/this-weekend"),"Columbia SC must be seeded at the bare slug");
 assert.ok(!urls.some(u=>u.includes("columbia-sc")),"columbia-sc 404s and must not be seeded");
 // miamionthecheap returns 403 to server fetches even with the reader's own
 // headers, so it can never ingest — not seeded.
 assert.ok(!names.some(n=>/miamionthecheap/i.test(n)),"miamionthecheap must not be seeded (403 to the reader)");
 assert.ok(!urls.some(u=>u.includes("miamionthecheap")),"miamionthecheap must not be seeded (403 to the reader)");
});
