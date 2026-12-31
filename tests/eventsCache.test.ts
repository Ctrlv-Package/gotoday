import {test} from "node:test";
import assert from "node:assert/strict";
import {eventsCacheKey,eventsCacheGet,eventsCacheSet,eventsCacheClear,EVENTS_CACHE_TTL_MS,EVENTS_CACHE_MAX_ENTRIES} from "../lib/eventsCache";
import {softRetryDue,SOFT_RETRY_MS} from "../lib/schema";

// The /api/events cache (Dec 31, 2026). The personalization hazard it must never
// create: serving one visitor a body built for another. The route's body is the
// same for everyone (it never reads the session — personal state loads through
// /api/me), so the cache's whole job is keyed correctness: a body is only ever
// served for the exact search that built it. These tests pin that: every parameter
// that shapes the answer is in the key, parameter order doesn't matter, entries
// age out on the TTL, and the size cap evicts the oldest first.

const BASE="postalCode=33326&radius=25&range=today&today=2026-12-31&lat=26.17&lng=-80.26";

test("the same search in a different parameter order is the same key",()=>{
 const a=eventsCacheKey(new URLSearchParams("range=today&postalCode=33326&radius=25"));
 const b=eventsCacheKey(new URLSearchParams("postalCode=33326&radius=25&range=today"));
 assert.equal(a,b);
});

test("every parameter that shapes the answer changes the key",()=>{
 const base=eventsCacheKey(new URLSearchParams(BASE));
 const variants=[
  "postalCode=33327&radius=25&range=today&today=2026-12-31&lat=26.17&lng=-80.26",
  "postalCode=33326&radius=10&range=today&today=2026-12-31&lat=26.17&lng=-80.26",
  "postalCode=33326&radius=25&range=next7&today=2026-12-31&lat=26.17&lng=-80.26",
  "postalCode=33326&radius=25&range=today&today=2027-01-01&lat=26.17&lng=-80.26",
  "postalCode=33326&radius=25&range=today&today=2026-12-31&lat=26.2&lng=-80.26",
  "postalCode=33326&radius=25&range=today&today=2026-12-31&lat=26.17&lng=-80.3",
  BASE+"&q=farmers",
  BASE+"&big=1",
  BASE+"&popular=1",
  BASE+"&hot=1",
 ];
 for(const v of variants)assert.notEqual(eventsCacheKey(new URLSearchParams(v)),base,v);
});

test("a stored answer comes back only for its own key, until the TTL runs out",()=>{
 eventsCacheClear();
 const body={events:[{id:"db-1"}]};
 eventsCacheSet("a=1",body,1_000_000);
 assert.equal(eventsCacheGet("a=1",1_000_000),body);
 assert.equal(eventsCacheGet("a=2",1_000_000),null);
 assert.equal(eventsCacheGet("a=1",1_000_000+EVENTS_CACHE_TTL_MS-1),body);
 assert.equal(eventsCacheGet("a=1",1_000_000+EVENTS_CACHE_TTL_MS),null);
});

test("the size cap evicts the oldest entries first",()=>{
 eventsCacheClear();
 for(let i=0;i<EVENTS_CACHE_MAX_ENTRIES+5;i++)eventsCacheSet(`k=${i}`,{i},2_000_000+i);
 // Checked inside the TTL, so a null here can only mean eviction, not expiry.
 assert.equal(eventsCacheGet("k=0",2_050_000),null);
 assert.equal(eventsCacheGet("k=4",2_050_000),null);
 assert.deepEqual(eventsCacheGet(`k=${EVENTS_CACHE_MAX_ENTRIES+4}`,2_050_000),{i:EVENTS_CACHE_MAX_ENTRIES+4});
});

test("a hit refreshes an entry's place in line, so a popular search survives the cap",()=>{
 eventsCacheClear();
 eventsCacheSet("hot=1",{v:1},3_000_000);
 for(let i=0;i<EVENTS_CACHE_MAX_ENTRIES-1;i++)eventsCacheSet(`x=${i}`,{i},3_000_100+i);
 assert.deepEqual(eventsCacheGet("hot=1",3_001_000),{v:1});
 eventsCacheSet("new=1",{v:2},3_002_000);
 // The refreshed entry outlived the oldest untouched one.
 assert.deepEqual(eventsCacheGet("hot=1",3_002_001),{v:1});
 assert.equal(eventsCacheGet("x=0",3_002_001),null);
});

test("after a soft schema failure, soft reads wait out the pause before retrying",()=>{
 assert.equal(softRetryDue(0,1_000_000),true);
 assert.equal(softRetryDue(1_000_000,1_000_000+SOFT_RETRY_MS-1),false);
 assert.equal(softRetryDue(1_000_000,1_000_000+SOFT_RETRY_MS),true);
});
