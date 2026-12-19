import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {badgeClass,detailBadges,facetsFor} from "../lib/facets";

// Every badge gets a color based on its meaning — not random, and the same tag
// looks the same on the detail page and on the cards (one shared badgeClass).

test("badgeClass colors every tag by meaning", () => {
  const expected:Record<string,string>={
    Paid:"paid",Free:"free",Kids:"age",Family:"family",Adults:"adults",
    Outdoor:"outdoor",Indoor:"indoor",Music:"music",Sports:"sports",
    Arts:"arts","Arts & Theatre":"arts",
  };
  for(const [label,cls] of Object.entries(expected))assert.equal(badgeClass(label),cls,label);
  assert.equal(badgeClass("Ages 5–11"),"age");
  assert.equal(badgeClass("paid"),"paid","lookup is case-insensitive for card tags");
  assert.equal(badgeClass("Something else"),"","unknown labels stay plain grey");
});

test("Free and Paid never share a color — and Free green stays distinct from Outdoor teal", () => {
  assert.notEqual(badgeClass("Free"),badgeClass("Paid"));
  assert.notEqual(badgeClass("Free"),badgeClass("Outdoor"));
  assert.notEqual(badgeClass("Paid"),badgeClass("Outdoor"));
});

test("detailBadges colors Hoffman's row: Paid amber, Kids purple, Family blue, Outdoor teal", () => {
  const hoffman={
    title:"Hoffman's Chocolates Winter Wonderland",
    desc:"Hoffman's Chocolates Winter Wonderland at Flamingo Gardens, presented by Amazon. Stroll beneath thousands of glowing holiday displays, enjoy live entertainment, and warm up by the fire with s'mores (available for purchase). Saturday, December 12, 5:30–9:30 PM.",
    tags:["Kids","Family","Paid","Outdoor"],source:"Flamingo Gardens · Instagram",
    venue:"Flamingo Gardens",isFree:false,
    priceText:"$24 adults (12+) · $17 children (3–11) · Free ages 2 and under · Members save 25%",
    category:"Family",
  };
  const badges=detailBadges({isFree:false,facets:facetsFor(hoffman as any) as any,category:"Family"});
  assert.deepEqual(badges.map(b=>[b.label,b.cls]),[
    ["Paid","b paid"],["Kids","b age"],["Family","b family"],["Outdoor","b outdoor"],
  ]);
});

test("detailBadges colors a free event green and never amber", () => {
  const badges=detailBadges({isFree:true,facets:["Free","Kids","Family","Outdoor"] as any,ages:"Ages 5–11",category:"Family"});
  assert.deepEqual(badges.map(b=>[b.label,b.cls]),[
    ["Free","b free"],["Ages 5–11","b age"],["Family","b family"],["Outdoor","b outdoor"],
  ]);
  assert.ok(!badges.some(b=>b.cls==="b paid"));
});

test("cards use the same badge colors as the detail page, and the CSS defines them", () => {
  // Cards render cardBadges(), which is detailBadges() minus the cost tag —
  // so the colors come from the same shared mapping, not a second list.
  // The card lives in the shared EventCard component (step 1A), not inline in
  // the homepage anymore.
  const page=readFileSync(new URL("../app/components/EventCard.tsx",import.meta.url),"utf8");
  assert.ok(page.includes("cardBadges({isFree:"),"card labels do not use cardBadges");
  assert.ok(!page.includes("badgeClass(x)"),"card labels still use the old displayTags path");
  const css=readFileSync(new URL("../app/globals.css",import.meta.url),"utf8");
  for(const c of ["paid","family","adults","outdoor","indoor","music","sports","arts"])assert.ok(css.includes(`.b.${c}`),`missing .b.${c} in globals.css`);
  for(const c of ["paid","family","outdoor","indoor","music","sports","arts"])assert.ok(css.includes(`.tags span.${c}`),`missing .tags span.${c} in globals.css`);
});
