import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {ES, RU} from "../lib/i18n-dict";

// Pedro, Dec 12: tapping Search or "Use my location" in the samples'
// "See events near you" prompt closed the prompt and left the person staring
// at the samples with no sign anything was happening — the loading state
// ("Finding your location…", "Searching…") renders at the top of the page,
// out of view, until they scroll up themselves.
const src = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
const searchZip = src.slice(src.indexOf("function searchZip"), src.indexOf("\n", src.indexOf("function searchZip")));
const useLocation = src.slice(src.indexOf("function useLocation"), src.indexOf("\n function switchMode"));
const promptOverlay = src.slice(src.indexOf("promptOverlay"));

test("a ZIP search scrolls to the results before the fetch, not after it lands", () => {
 assert.ok(searchZip.includes("scrollIntoView"), "searchZip never scrolls to the results");
 assert.ok(
  searchZip.indexOf("scrollIntoView") < searchZip.indexOf("load("),
  "searchZip must scroll to #results before load() runs, or the person watches the samples with no feedback while the fetch runs",
 );
});

test("searchZip returns the load promise so the prompt can close when results land", () => {
 assert.ok(searchZip.includes("return load("), "searchZip must return the load promise");
});

test("a failed ZIP search goes back to the top so the ZIP error is in view", () => {
 assert.ok(
  searchZip.includes("else window.scrollTo({top:0"),
  "on ok===false searchZip must scroll to the top, where the ZIP error under the search box is visible",
 );
});

test("Use my location scrolls to the top at once, before the browser is asked", () => {
 assert.ok(useLocation.includes("window.scrollTo({top:0"), "useLocation never scrolls to the top");
 assert.ok(
  useLocation.indexOf("window.scrollTo({top:0") < useLocation.indexOf("getCurrentPosition"),
  "useLocation must scroll to the hero (where the locating spinner is) before getCurrentPosition, or the permission wait is invisible down at the samples",
 );
});

test("useLocation tells its caller when the search settles", () => {
 assert.ok(useLocation.startsWith("function useLocation(onDone"), "useLocation must take an onDone callback");
 assert.ok(
  useLocation.includes("await load(\"\",range,c,radius);onDone?.()"),
  "useLocation must call onDone after the events load, so a caller waiting on it can close",
 );
});

test("the samples prompt lives outside the start section, so a search cannot unmount it", () => {
 const startIdx = src.indexOf("{!hasPlace&&<section");
 const hasPlaceIdx = src.indexOf("{hasPlace&&<section");
 const overlayIdx = src.indexOf("promptOverlay");
 assert.ok(startIdx > -1 && hasPlaceIdx > startIdx, "homepage sections not found");
 assert.ok(
  overlayIdx > hasPlaceIdx,
  "the prompt overlay must render after the results section, not inside the start section — hasPlace flipping to true unmounts the start section and used to close the prompt the instant it was submitted",
 );
});

test("the prompt shows the tapped button's progress while the search runs", () => {
 assert.ok(promptOverlay.includes('promptBusy==="zip"'), "prompt has no ZIP-busy state");
 assert.ok(promptOverlay.includes('promptBusy==="loc"'), "prompt has no location-busy state");
 assert.ok(
  promptOverlay.includes('t("Searching…")') && promptOverlay.includes('className="spin"'),
  "the prompt Search button must show a spinner and Searching… while busy",
 );
 assert.ok(
  promptOverlay.includes('"Finding your location…"') && promptOverlay.includes('"Finding events near you…"'),
  "the prompt Use-my-location button must show Finding your location… (then Finding events near you…) while busy",
 );
 assert.equal(
  (promptOverlay.match(/disabled=\{promptBusy!==null\}/g) || []).length,
  3,
  "the prompt input and both buttons must be disabled while a search is running",
 );
});

test("the prompt closes when the search settles, and closing it never stops the search", () => {
 assert.ok(src.includes("async function submitPrompt()"), "submitPrompt must await the search");
 assert.ok(
  src.includes("await searchZip(promptZip.trim())") && src.includes("finally{closePrompt()}"),
  "submitPrompt must close the prompt in a finally after the search settles",
 );
 assert.ok(
  promptOverlay.includes("useLocation(closePrompt)"),
  "the prompt's Use-my-location button must close the prompt through useLocation's onDone, after the search settles",
 );
 assert.ok(promptOverlay.includes("onClick={closePrompt}"), "the prompt backdrop/close must use closePrompt");
});

test("the samples still open the prompt, cover-filled, with their Free overlay", () => {
 assert.ok(src.includes('className="pic cover"'), "samples lost their cover treatment");
 assert.ok(src.includes('onClick={()=>setPromptOpen(true)}'), "sample cards no longer open the prompt");
 assert.ok(src.includes('<em className="freeBadge">{t("Free")}</em>'), "samples lost their Free overlay");
});

test("the hero search paths are unchanged", () => {
 assert.ok(src.includes("function submitZip(){searchZip(zip.trim())}"), "hero ZIP submit changed");
 // The hero button wraps useLocation so the click event doesn't land in
 // its onDone parameter (a bare onClick={useLocation} would not typecheck).
 assert.ok(src.includes("onClick={()=>useLocation()}"), "hero Use-my-location button changed");
});

test("prompt busy strings are translated in ES and RU", () => {
 for (const s of ["Searching…", "Finding your location…", "Finding events near you…"]) {
  assert.ok(ES[s]?.length, `ES missing: ${s}`);
  assert.ok(RU[s]?.length, `RU missing: ${s}`);
 }
});
