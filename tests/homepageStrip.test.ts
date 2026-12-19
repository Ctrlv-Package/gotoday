import test from "node:test";
import assert from "node:assert/strict";
import {ES, RU} from "../lib/i18n-dict";

// Every string the homepage strip renders through t(). A missing key fails
// silently (English fallback), so the dict coverage is asserted here.
const STRIP_STRINGS = [
 "Find free events",
 "near you.",
 "Events like these, near you",
 "Find near me",
 "See events near you",
 "Enter your ZIP code or use your location to see real events near you.",
 "Concert under the city skyline",
 "Saturday farmers market",
 "Summer music festival",
];

test("homepage strip strings are translated in ES and RU", () => {
 for (const s of STRIP_STRINGS) {
  assert.ok(ES[s]?.length, `ES missing: ${s}`);
  assert.ok(RU[s]?.length, `RU missing: ${s}`);
 }
});

test("retired homepage strings are gone from the dicts", () => {
 for (const s of ["Happening today", "near you today.", "Find your", "next thing."]) {
  assert.equal(ES[s], undefined, `ES still has: ${s}`);
  assert.equal(RU[s], undefined, `RU still has: ${s}`);
 }
});

// Sample photos must always fill the card (object-fit: cover, the .pic
// default). fitPic letterboxes non-16:9 photos via the "whole" class, and it
// only runs from img onLoad — which a cached image can beat during hydration.
// That race made the portrait market sample render narrow with gradient sides
// on first load and full-bleed on refresh. Samples are illustrations, so they
// never run fitPic; real event cards still do.
import {readFileSync} from "node:fs";

test("sample strip photos never run fitPic, event cards still do", () => {
 const src = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
 const lines = src.split("\n");
 const sampleImg = lines.find((l) => l.includes("src={s.image}"));
 assert.ok(sampleImg, "sample strip img not found");
 assert.equal(
  sampleImg.includes("fitPic"),
  false,
  "sample img must not run fitPic or a portrait sample letterboxes on first load",
 );
 // The event card lives in the shared EventCard component (step 1A), not inline
 // in the homepage anymore — same markup, same fitPic call.
 const card = readFileSync(new URL("../app/components/EventCard.tsx", import.meta.url), "utf8");
 const eventImg = card.split("\n").find((l) => l.includes("src={e.image}") && l.includes("picMain"));
 assert.ok(eventImg, "event card img not found");
 assert.equal(eventImg.includes("fitPic"), true, "event cards still use fitPic");
});

// Samples are stock illustrations, not event photos (Pedro, Dec 12): they
// fill the frame edge-to-edge with object-fit: cover, exactly like they did
// before the no-crop change — there is no subject to protect, so cropping
// them is fine and they look stunning that way. The no-crop change broke
// them (contain + the .pic gradient showing through as solid purple/magenta
// sides), and the blurred fill from PR #71 still wasn't the old look. So the
// samples carry a "cover" class with no blurred-copy layer: the photo covers
// the 16/9 frame, the inline gradient is only a load/error fallback.
test("sample strip photos fill the frame with cover, no blurred layer", () => {
 const page = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
 const lines = page.split("\n");
 const samplePic = lines.find((l) => l.includes('className="pic cover"'));
 assert.ok(samplePic, "sample cards must carry the cover class");
 assert.ok(!samplePic.includes("whole"), "sample cards must not use the whole/blur treatment");
 const sampleBlur = lines.find((l) => l.includes('className="picBlur"') && l.includes("src={s.image}"));
 assert.equal(sampleBlur, undefined, "sample cards must not render a picBlur img");
 const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
 assert.match(css, /\.pic\.cover \.picMain\{[^}]*object-fit:cover/, "cover class must fill the frame");
 // The samples' Free overlay stays — every card image carries Free or Paid.
 const sampleBadge = lines.find((l) => l.includes('className="freeBadge"') && l.includes('t("Free")'));
 assert.ok(sampleBadge, "sample cards keep the Free overlay");
});
