import {test,afterEach} from "node:test";
import assert from "node:assert/strict";
import {buildKeywordFilter,searchWords} from "../lib/searchFilter";
import {dbPoolOptions} from "../lib/db";
import {zipCoords} from "../lib/zipLookup";

// Server-side keyword search (item 1), pool/TLS config (items 2 & 9), ZIP failure modes (item 4).

test("keyword filter: empty or one-letter-only input adds no clause",()=>{
 assert.deepEqual(buildKeywordFilter("",7),{clause:"",params:[]});
 assert.deepEqual(buildKeywordFilter("  ",7),{clause:"",params:[]});
 assert.deepEqual(buildKeywordFilter("a b",7),{clause:"",params:[]});
 assert.deepEqual(searchWords("a farmers  market"),["farmers","market"]);
});

test("keyword filter: one word matches title, venue, description, category, genre or tags with one placeholder",()=>{
 const f=buildKeywordFilter("farmers",7);
 assert.equal(f.clause," and (e.title ilike $7 or v.name ilike $7 or e.description ilike $7 or e.category ilike $7 or e.genre ilike $7 or array_to_string(e.tags,' ') ilike $7)");
 assert.deepEqual(f.params,["%farmers%"]);
});

test("keyword filter: a word that names a facet also matches the facet itself",()=>{
 const outdoor=buildKeywordFilter("outdoor",7);
 assert.match(outdoor.clause,/array_to_string\(e\.tags,' '\) ilike \$7/);
 assert.match(outdoor.clause,/v\.name ~\* /);
 assert.match(outdoor.clause,/e\.title ~\* /);
 assert.deepEqual(outdoor.params,["%outdoor%"]);
 const paid=buildKeywordFilter("paid",7);
 assert.match(paid.clause,/e\.is_free is not true/);
 assert.match(paid.clause,/e\.price_text ilike '%\$%'/);
 const free=buildKeywordFilter("free",7);
 assert.match(free.clause,/e\.is_free is true/);
 const kids=buildKeywordFilter("kids",7);
 assert.match(kids.clause,/e\.age_max <= 17/);
 assert.match(kids.clause,/e\.title ~\* /);
 assert.deepEqual(kids.params,["%kids%"]);
});

test("keyword filter: facet words still AND across words, one placeholder each",()=>{
 const f=buildKeywordFilter("paid outdoor",7);
 assert.match(f.clause,/e\.is_free is not true/);
 assert.match(f.clause,/v\.name ~\* /);
 assert.match(f.clause,/ and \(/);
 assert.deepEqual(f.params,["%paid%","%outdoor%"]);
});

test("keyword filter: every word must match somewhere (AND across words)",()=>{
 const f=buildKeywordFilter("farmers market",8);
 assert.match(f.clause,/\(e\.title ilike \$8/);
 assert.match(f.clause,/and \(e\.title ilike \$9/);
 assert.deepEqual(f.params,["%farmers%","%market%"]);
});

test("keyword filter: LIKE wildcards in the input are escaped, not wild",()=>{
 const f=buildKeywordFilter("100% free_sale",7);
 assert.deepEqual(f.params,["%100\\%%","%free\\_sale%"]);
});

test("keyword filter: long input is capped",()=>{
 assert.ok(searchWords("w ".repeat(20)).length<=8);
 assert.ok(searchWords("x".repeat(200)).join("").length<=100);
});

test("pool defaults: verified TLS, pool 10, 30s statement timeout",()=>{
 const o=dbPoolOptions({} as NodeJS.ProcessEnv);
 assert.deepEqual(o.ssl,{rejectUnauthorized:true});
 assert.equal(o.max,10);
 assert.equal(o.statement_timeout,30000);
 assert.equal(o.connectionTimeoutMillis,5000);
});

test("pool config: DATABASE_SSL_MODE=require keeps TLS but skips verification (self-signed Hetzner box)",()=>{
 const o=dbPoolOptions({DATABASE_SSL_MODE:"require"} as unknown as NodeJS.ProcessEnv);
 assert.deepEqual(o.ssl,{rejectUnauthorized:false});
});

test("pool config: DATABASE_SSL_MODE=disable turns TLS off (same-host connection only)",()=>{
 const o=dbPoolOptions({DATABASE_SSL_MODE:"disable"} as unknown as NodeJS.ProcessEnv);
 assert.equal(o.ssl,false);
});

test("pool config: PGSSLMODE is honored, unknown modes fall back to verify-full",()=>{
 assert.deepEqual(dbPoolOptions({PGSSLMODE:"require"} as unknown as NodeJS.ProcessEnv).ssl,{rejectUnauthorized:false});
 assert.deepEqual(dbPoolOptions({DATABASE_SSL_MODE:"bogus"} as unknown as NodeJS.ProcessEnv).ssl,{rejectUnauthorized:true});
});

test("pool config: PG_POOL_MAX and PG_STATEMENT_TIMEOUT_MS are honored and clamped",()=>{
 const o=dbPoolOptions({PG_POOL_MAX:"3",PG_STATEMENT_TIMEOUT_MS:"5000"} as unknown as NodeJS.ProcessEnv);
 assert.equal(o.max,3);
 assert.equal(o.statement_timeout,5000);
 assert.equal(dbPoolOptions({PG_POOL_MAX:"999"} as unknown as NodeJS.ProcessEnv).max,50);
 assert.equal(dbPoolOptions({PG_POOL_MAX:"abc"} as unknown as NodeJS.ProcessEnv).max,10);
});

// ZIP lookup: stub fetch so no network is needed.
const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch});
const stubFetch=(impl:any)=>{globalThis.fetch=impl};

test("ZIP lookup: a 404 means the ZIP doesn't exist",async()=>{
 stubFetch(async()=>({status:404,ok:false}));
 assert.deepEqual(await zipCoords("99999"),{ok:false,reason:"bad"});
});

test("ZIP lookup: a non-404 failure means the service is unavailable (not a bad ZIP)",async()=>{
 stubFetch(async()=>({status:500,ok:false}));
 assert.deepEqual(await zipCoords("33326"),{ok:false,reason:"unavailable"});
 stubFetch(async()=>{throw new Error("down")});
 assert.deepEqual(await zipCoords("33327"),{ok:false,reason:"unavailable"});
});

test("ZIP lookup: a good answer returns coords and remembers the place name",async()=>{
 stubFetch(async()=>({status:200,ok:true,json:async()=>({places:[{"place name":"Sunrise","state abbreviation":"FL",latitude:"26.12",longitude:"-80.25"}]})}));
 const r=await zipCoords("33328");
 assert.equal(r.ok,true);
 if(r.ok)assert.deepEqual(r.coords,[26.12,-80.25]);
});

test("ZIP lookup: a malformed ZIP never touches the network",async()=>{
 let called=false;
 stubFetch(async()=>{called=true;return{status:200,ok:true,json:async()=>({})}});
 assert.deepEqual(await zipCoords("abc"),{ok:false,reason:"bad"});
 assert.equal(called,false);
});
