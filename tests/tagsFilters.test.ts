import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {facetsFor,detailBadges,displayTags} from "../lib/facets";
import {CHIPS,matchesQueryWords,type EventItem} from "../app/components/homeShared";

// One badges row, one filter set, one search: Paid/Outdoor/Indoor are first-class
// tags, not a second row below About.

// Hoffman's Chocolates Winter Wonderland, db-7980831, as the reader stored it.
const hoffman = {
  title: "Hoffman's Chocolates Winter Wonderland",
  desc: "Hoffman's Chocolates Winter Wonderland at Flamingo Gardens, presented by Amazon. Stroll beneath thousands of glowing holiday displays, enjoy live entertainment, and warm up by the fire with s'mores (available for purchase). Saturday, December 12, 5:30–9:30 PM.",
  tags: ["Kids", "Family", "Paid", "Outdoor"],
  source: "Flamingo Gardens · Instagram",
  venue: "Flamingo Gardens",
  isFree: false,
  priceText: "$24 adults (12+) · $17 children (3–11) · Free ages 2 and under · Members save 25%",
  category: "Family",
};
const hoffmanCard: EventItem = {
  title: hoffman.title, city: "Davie, FL", venue: "Flamingo Gardens",
  desc: hoffman.desc, category: "Family", tags: hoffman.tags, isFree: false,
  facets: ["Kids", "Family", "Big events", "Paid", "Outdoor"], labels: ["Paid", "Outdoor"],
};

test("facetsFor emits Paid and Outdoor for a paid outdoor event", () => {
  const f = facetsFor(hoffman as any);
  assert.ok(f.includes("Paid"), String(f));
  assert.ok(f.includes("Outdoor"), String(f));
  assert.ok(f.includes("Kids"), String(f));
  assert.ok(f.includes("Family"), String(f));
  assert.ok(!f.includes("Free"), String(f));
});

test("facetsFor never emits Free and Paid together", () => {
  const free = facetsFor({title: "Free Family Movie Night", desc: "Free movie in the park, bring a blanket.", tags: ["Free", "Family"], source: "City of Sunrise", venue: "Sunrise Park", isFree: true, category: "Family"} as any);
  assert.ok(free.includes("Free"), String(free));
  assert.ok(!free.includes("Paid"), String(free));
  const paid = facetsFor({title: "Movie in the Park: Moana", desc: "Tickets $5 at the gate", source: "City of Weston", tags: []} as any);
  assert.ok(paid.includes("Paid"), String(paid));
  assert.ok(!paid.includes("Free"), String(paid));
});

test("detailBadges puts every tag in one row above the title, in order", () => {
  const labels = detailBadges({isFree: false, facets: facetsFor(hoffman as any) as any, category: "Family"}).map(b => b.label);
  assert.deepEqual(labels, ["Paid", "Kids", "Family", "Outdoor"]);
});

test("detailBadges shows Free, never Paid, for a free event — and keeps ages over Kids", () => {
  const labels = detailBadges({isFree: true, facets: ["Free", "Kids", "Family", "Outdoor"] as any, ages: "Ages 5–11", category: "Family"}).map(b => b.label);
  assert.deepEqual(labels, ["Free", "Ages 5–11", "Family", "Outdoor"]);
  const ended = detailBadges({isFree: false, facets: ["Paid"] as any, ended: true, dayPassed: true}).map(b => b.label);
  assert.deepEqual(ended, ["Paid", "This date has passed"]);
});

test("detail page has no tag row below About: badges are the only tag list", () => {
  const src = readFileSync(new URL("../app/events/[id]/page.tsx", import.meta.url), "utf8");
  assert.ok(!src.includes("tagRow"), "tagRow still rendered below About");
  assert.ok(src.includes("detailBadges"), "detail page does not use detailBadges");
});

test("cards keep Paid and Outdoor in their labels", () => {
  const labels = displayTags(hoffman as any, facetsFor(hoffman as any) as any);
  assert.ok(labels.includes("Paid"), String(labels));
  assert.ok(labels.includes("Outdoor"), String(labels));
});

test("filters offer Paid, Outdoor and Indoor chips", () => {
  for (const c of ["Paid", "Outdoor", "Indoor"]) assert.ok(CHIPS.includes(c), `CHIPS missing ${c}: ${CHIPS}`);
});

test("search by tag finds the event even when the word is nowhere in the text", () => {
  // "outdoor", "paid" and "kids" appear in no title/description here — only in facets/tags.
  assert.ok(matchesQueryWords(hoffmanCard, ["outdoor"]));
  assert.ok(matchesQueryWords(hoffmanCard, ["paid"]));
  assert.ok(matchesQueryWords(hoffmanCard, ["kids"]));
  assert.ok(matchesQueryWords(hoffmanCard, ["winter", "outdoor"]));
  assert.ok(!matchesQueryWords(hoffmanCard, ["free"]));
  assert.ok(!matchesQueryWords(hoffmanCard, ["farmers"]));
  assert.ok(!matchesQueryWords(hoffmanCard, ["free", "outdoor"]));
});

test("search by tag agrees with the server for is-free and venue-only cases", () => {
  // Paid by isFree alone: no Paid facet, no "$" in the text — the server's
  // is_free fragment still matches, so the client must not drop it.
  const noFacetPaid: EventItem = {title: "Gala Night", city: "Davie, FL", venue: "Civic Center", desc: "An evening gala.", isFree: false, facets: [], tags: []};
  assert.ok(matchesQueryWords(noFacetPaid, ["paid"]));
  assert.ok(!matchesQueryWords(noFacetPaid, ["free"]));
  // Outdoor from the venue alone: no Outdoor facet, no "outdoor" in the text.
  const venueOutdoor: EventItem = {title: "Garden Walk", city: "Davie, FL", venue: "Flamingo Gardens", desc: "A morning walk.", isFree: true, facets: ["Free"], tags: []};
  assert.ok(matchesQueryWords(venueOutdoor, ["outdoor"]));
  assert.ok(!matchesQueryWords(venueOutdoor, ["indoor"]));
  // A free event answers "free" and never "paid".
  const freeEvent: EventItem = {title: "Free Movie Night", city: "Sunrise, FL", venue: "Sunrise Park", desc: "Movie under the stars.", isFree: true, facets: ["Free", "Family"], tags: []};
  assert.ok(matchesQueryWords(freeEvent, ["free"]));
  assert.ok(!matchesQueryWords(freeEvent, ["paid"]));
});
