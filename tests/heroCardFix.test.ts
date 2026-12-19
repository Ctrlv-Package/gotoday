import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {facetsFor, detailBadges, cardBadges, costLabel, badgeClass} from "../lib/facets";
import {buildKeywordFilter} from "../lib/searchFilter";
import {CHIPS, matchesQueryWords, type EventItem} from "../app/components/homeShared";

// Hero white bands + card/detail tag mismatch (Pedro, Dec 12): the hero's
// blurred fill was painted over by the photo's own near-white background, and
// cards showed a different, smaller tag set than the detail page — with the
// cost as a floating overlay instead of part of the row.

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
const hoffmanFacets = ["Kids", "Family", "Big events", "Paid", "Outdoor"];
const freeEvent: EventItem = {
  title: "Paws with Claus", city: "Davie, FL", venue: "Peaceful Ridge Dog Park",
  desc: "Free holiday event for Davie dogs.", category: "Family", isFree: true,
  facets: ["Family", "Free", "Outdoor"], tags: ["Free", "Outdoor"],
};

// (a) SPLIT BY SURFACE (Pedro, Dec 12): the hero frame follows the photo's
// natural aspect with no blur and no bands; real cards share one uniform 16/9
// frame with the photo whole over a blurred copy of itself. Uniform card
// heights in the grid; no cover-crop of real photos anywhere. Samples are
// stock illustrations, so they cover the frame instead (restored pre-#69).
test("hero: frame follows the photo's natural aspect, no blur layer, no bands", () => {
  const css = readFileSync("app/globals.css", "utf8");
  const heroBase = css.match(/^\.detailHero\{[^}]*\}/m);
  assert.ok(heroBase, "missing .detailHero rule");
  assert.match(heroBase[0], /max-height:520px/);
  assert.ok(!/aspect-ratio/.test(heroBase[0]), "hero has no fixed frame");
  assert.ok(!/object-fit/.test(heroBase[0]), "hero does not letterbox");
  assert.ok(!/background:/.test(heroBase[0]), "hero has no band background");
  assert.ok(!/heroBlur/.test(css), "no blurred layer on the hero");
  const hero = readFileSync("app/components/HeroImage.tsx", "utf8");
  assert.ok(!hero.includes("heroBlur"), "HeroImage must not render a blur layer");
  assert.ok(!hero.includes("setWhole"), "HeroImage must not track a whole/blur state");
  // Very wide graphics keep their cover window — untouched by this fix.
  assert.match(css, /\.heroWrap\.wide \.detailHero\{[^}]*object-fit:cover/);
});

test("cards: one uniform frame, whole photo over a blurred copy (samples cover instead)", () => {
  const css = readFileSync("app/globals.css", "utf8");
  assert.match(css, /\.pic\{[^}]*aspect-ratio:16\/9/, "cards share one uniform frame");
  assert.match(css, /\.pic img\{[^}]*object-fit:contain/, "card photos default to contain");
  assert.match(css, /\.pic \.picBlur\{[^}]*filter:blur\(18px\)/, "cards have the blurred fill");
  assert.match(css, /\.pic\.whole \.picBlur\{[^}]*display:block/, "blur shows with the whole class");
  assert.ok(!/\.pic\.whole \.picMain\{[^}]*object-fit:cover/.test(css), "no card rule re-introduces cover");
  // Real cards: blur img + fitPic on load. They live in the shared EventCard
  // component (step 1A), not inline in the homepage anymore.
  const card = readFileSync("app/components/EventCard.tsx", "utf8");
  assert.match(card, /<img className="picBlur" src=\{imageVariantUrl\(e\.image,400\)/);
  assert.match(card, /onLoad=\{x=>fitPic\(x\.currentTarget\)\}/);
  const page = readFileSync("app/page.tsx", "utf8");
  // Samples: stock illustrations, so they fill the frame with cover (restored
  // pre-#69 treatment) — no blurred layer, no letterbox, no fitPic race.
  const samplePic = page.split("\n").find(l => l.includes('className="pic cover"'));
  assert.ok(samplePic, "sample cards must carry the cover class");
  assert.ok(!samplePic.includes("whole"), "sample cards must not use the whole/blur treatment");
  assert.ok(!page.split("\n").find(l => l.includes('className="picBlur"') && l.includes("src={s.image}")), "samples must not render a picBlur img");
  assert.match(css, /\.pic\.cover \.picMain\{[^}]*object-fit:cover/, "cover class must fill the frame");
  assert.ok(!page.split("\n").find(l => l.includes("src={s.image}"))?.includes("fitPic"), "samples never run fitPic");
});

// (b) Card badges equal the detail badges, minus the cost tag (the overlay
// states it), same set, same order, same color classes.
test("card badges equal detail badges minus the cost tag (Hoffman)", () => {
  const detail = detailBadges({isFree: false, facets: hoffmanFacets as any, category: "Family"});
  assert.deepEqual(detail.map(b => b.label), ["Paid", "Kids", "Family", "Outdoor"]);
  const cards = cardBadges({isFree: false, facets: hoffmanFacets as any, category: "Family"});
  assert.deepEqual(cards.map(b => b.label), ["Kids", "Family", "Outdoor"]);
  assert.deepEqual(cards.map(b => b.cls), ["age", "family", "outdoor"]);
  // Same classes the detail row uses, minus the "b " prefix (cards use .tags span styles).
  assert.deepEqual(cards.map(b => b.cls), detail.slice(1).map(b => b.cls.replace(/^b\s*/, "")));
  const freeCards = cardBadges({isFree: true, facets: ["Family", "Free", "Outdoor"] as any, category: "Family"});
  assert.deepEqual(freeCards.map(b => b.label), ["Family", "Outdoor"]);
  assert.ok(!freeCards.some(b => b.label === "Free" || b.label === "Paid"));
});

test("card badges include ages and suppress Kids then, like the detail row", () => {
  const cards = cardBadges({isFree: false, facets: ["Kids", "Family", "Paid"] as any, ages: "Ages 5–11", category: "Family"});
  assert.deepEqual(cards.map(b => b.label), ["Ages 5–11", "Family"]);
  assert.deepEqual(cards.map(b => b.cls), ["age", "family"]);
});

// (c) Every card image carries exactly one Free/Paid overlay.
test("costLabel marks every event Free or Paid, never both, never neither", () => {
  assert.equal(costLabel(true, [] as any), "Free");
  assert.equal(costLabel(false, [] as any), "Paid");
  assert.equal(costLabel(false, ["Paid"] as any), "Paid");
  assert.equal(costLabel(true, ["Free"] as any), "Free");
  // Not-free with no Paid facet (paid event, no amount stored) is still Paid.
  assert.equal(costLabel(false, ["Kids", "Outdoor"] as any), "Paid");
  // Free wins when the facets say Free even if isFree is unset.
  assert.equal(costLabel(false, ["Free"] as any), "Free");
  assert.equal(badgeClass("Paid"), "paid");
  assert.equal(badgeClass("Free"), "free");
});

test("overlay: search cards and /today cards render the cost overlay with Paid styling", () => {
  const css = readFileSync("app/globals.css", "utf8");
  assert.match(css, /\.freeBadge\.paid\{background:#fef3c7;color:#92400e\}/);
  // Search cards are rendered by the shared EventCard component (step 1A).
  const page = readFileSync("app/components/EventCard.tsx", "utf8");
  assert.match(page, /costLabel\(!!e\.isFree,\(e\.facets\|\|\[\]\) as any\)/);
  assert.match(page, /freeBadge\$\{c==="Paid"\?" paid":""\}/);
  // No bare Free-only overlay left on real cards.
  assert.ok(!page.includes('(e.isFree||e.facets?.includes("Free"))&&<em className="freeBadge">'), "old Free-only overlay still present");
  const cityDay = readFileSync("app/today/CityDay.tsx", "utf8");
  assert.match(cityDay, /costLabel\(e\.isFree, e\.facets\)/);
  assert.match(cityDay, /freeBadge\$\{costLabel\(e\.isFree, e\.facets\) === "Paid" \? " paid" : ""\}/);
  // /today images use the same uniform frame + blurred fill, not cover.
  assert.ok(!cityDay.includes('objectFit: "cover"'), "CityDay still cover-crops");
  assert.match(cityDay, /className="pic whole"/);
  assert.match(cityDay, /className="picBlur"/);
});

// (d) Free and Paid never co-occur anywhere.
test("Free and Paid never co-occur in badges or the overlay", () => {
  for (const facets of [["Free"], ["Paid"], ["Free", "Paid"], []] as any[]) {
    const badges = detailBadges({isFree: facets.includes("Free"), facets});
    assert.ok(!(badges.some(b => b.label === "Free") && badges.some(b => b.label === "Paid")), String(facets));
    const cards = cardBadges({isFree: facets.includes("Free"), facets});
    assert.ok(!cards.some(b => b.label === "Free" || b.label === "Paid"));
    assert.ok(costLabel(facets.includes("Free"), facets) === "Free" || costLabel(facets.includes("Free"), facets) === "Paid");
  }
  const freeFacets = facetsFor({title: "Free Family Movie Night", desc: "Free movie in the park.", tags: ["Free", "Family"], source: "City of Sunrise", venue: "Sunrise Park", isFree: true, category: "Family"} as any);
  assert.ok(freeFacets.includes("Free") && !freeFacets.includes("Paid"), String(freeFacets));
});

// (e) FILTER/SEARCH GATE — the card refactor must not break filtering or search.
// The chip-row cost omission is display only: e.facets still carries Paid/Free.
test("gate: facets still carry Paid/Free after the card refactor (filters read facets)", () => {
  const f = facetsFor(hoffman as any);
  assert.ok(f.includes("Paid"), String(f));
  assert.ok(f.includes("Outdoor"), String(f));
  assert.ok(f.includes("Kids"), String(f));
  assert.ok(f.includes("Family"), String(f));
  assert.ok(!f.includes("Free"), String(f));
  // cardBadges must not mutate the facets the filters read.
  const facets = [...hoffmanFacets];
  cardBadges({isFree: false, facets: facets as any, category: "Family"});
  assert.deepEqual(facets, hoffmanFacets);
  // CHIPS set unchanged.
  assert.deepEqual(CHIPS, ["All", "Family", "Kids", "Adults", "Free", "Paid", "Music", "Arts & Theatre", "Sports", "Outdoor", "Indoor"]);
});

test("gate: every filter chip still matches the right events via facets", () => {
  // Mirrors the app/page.tsx filter predicate: a chip matches when the event's
  // facets carry it (Free also matches isFree).
  const matches = (e: EventItem, chip: string) =>
    chip === "Free" ? (e.facets?.includes("Free") || !!e.isFree) : !!e.facets?.includes(chip);
  for (const chip of ["Kids", "Family", "Paid", "Outdoor"]) assert.ok(matches(hoffmanCard, chip), chip);
  assert.ok(!matches(hoffmanCard, "Free"));
  assert.ok(!matches(hoffmanCard, "Indoor"));
  assert.ok(!matches(hoffmanCard, "Music"));
  for (const chip of ["Family", "Free", "Outdoor"]) assert.ok(matches(freeEvent, chip), chip);
  assert.ok(!matches(freeEvent, "Paid"));
  assert.ok(!matches(freeEvent, "Kids"));
  const indoor: EventItem = {title: "Indoor Play", city: "Davie, FL", desc: "Indoor play.", isFree: false, facets: ["Kids", "Indoor", "Paid"]};
  assert.ok(matches(indoor, "Indoor") && matches(indoor, "Paid") && matches(indoor, "Kids"));
  assert.ok(!matches(indoor, "Outdoor") && !matches(indoor, "Free"));
});

test("gate: tag-aware search still works server-side and client-side", () => {
  const outdoor = buildKeywordFilter("outdoor", 7);
  assert.match(outdoor.clause, /v\.name ~\* /);
  assert.match(outdoor.clause, /e\.title ~\* /);
  const paid = buildKeywordFilter("paid", 7);
  assert.match(paid.clause, /e\.is_free is not true/);
  assert.match(paid.clause, /e\.price_text ilike '%\$%'/);
  const free = buildKeywordFilter("free", 7);
  assert.match(free.clause, /e\.is_free is true/);
  const kids = buildKeywordFilter("kids", 7);
  assert.match(kids.clause, /e\.age_max <= 17/);
  // Client matcher mirrors the server: no server match dropped in the browser.
  assert.ok(matchesQueryWords(hoffmanCard, ["outdoor"]));
  assert.ok(matchesQueryWords(hoffmanCard, ["paid"]));
  assert.ok(matchesQueryWords(hoffmanCard, ["kids"]));
  assert.ok(!matchesQueryWords(hoffmanCard, ["free"]));
  assert.ok(matchesQueryWords(freeEvent, ["free"]));
  assert.ok(matchesQueryWords(freeEvent, ["outdoor"]));
  assert.ok(!matchesQueryWords(freeEvent, ["paid"]));
  const noFacetPaid: EventItem = {title: "Gala Night", city: "Davie, FL", venue: "Civic Center", desc: "An evening gala.", isFree: false, facets: [], tags: []};
  assert.ok(matchesQueryWords(noFacetPaid, ["paid"]));
  assert.ok(!matchesQueryWords(noFacetPaid, ["free"]));
});
