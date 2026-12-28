import test from "node:test";
import assert from "node:assert/strict";
import {trackEvent} from "../lib/analytics";

test("trackEvent fires the GA4 event when gtag is loaded",()=>{
 const calls:unknown[][]=[];(globalThis as any).window={gtag:(...a:unknown[])=>calls.push(a)};
 trackEvent("save_event");
 assert.deepEqual(calls,[["event","save_event"]]);
 delete (globalThis as any).window;
});

test("trackEvent stays silent without gtag and never throws",()=>{
 delete (globalThis as any).window;
 assert.doesNotThrow(()=>trackEvent("save_event"));
 (globalThis as any).window={};
 assert.doesNotThrow(()=>trackEvent("save_event"));
 delete (globalThis as any).window;
});


test("trackEvent passes params through to the GA4 event (place clicks carry the place)",()=>{
 const calls:unknown[][]=[];(globalThis as any).window={gtag:(...a:unknown[])=>calls.push(a)};
 trackEvent("place_click",{place_slug:"zoo-miami",place_town:"Miami"});
 trackEvent("place_events_click",{place_slug:"zoo-miami",place_town:"Miami"});
 assert.deepEqual(calls,[["event","place_click",{place_slug:"zoo-miami",place_town:"Miami"}],["event","place_events_click",{place_slug:"zoo-miami",place_town:"Miami"}]]);
 delete (globalThis as any).window;
});

test("trackEvent with params stays silent without gtag and never throws",()=>{
 delete (globalThis as any).window;
 assert.doesNotThrow(()=>trackEvent("place_click",{place_slug:"zoo-miami"}));
 (globalThis as any).window={};
 assert.doesNotThrow(()=>trackEvent("place_click",{place_slug:"zoo-miami"}));
 delete (globalThis as any).window;
});
