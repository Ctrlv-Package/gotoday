import test from "node:test";
import assert from "node:assert/strict";
import {adminAuthHeader,bearerMatches,isAdminOrCronRequest,isAdminRequest,requireAdmin,requireAdminOrCron} from "../lib/adminAuth";

// The shared admin check (review item 7): every admin/ingest route goes through
// lib/adminAuth, so a future route can't silently forget the check — and the
// compare is timing-safe instead of a plain !==.
const req=(authorization:string|null)=>({headers:{get:(n:string)=>n==="authorization"?authorization:null}});
const SECRET="test-admin-secret";

test("bearerMatches accepts the right secret and rejects the rest",()=>{
 assert.equal(bearerMatches(`Bearer ${SECRET}`,SECRET),true);
 assert.equal(bearerMatches("Bearer wrong",SECRET),false);
 assert.equal(bearerMatches(null,SECRET),false);
 assert.equal(bearerMatches(`Bearer ${SECRET}`,undefined),false);
 assert.equal(bearerMatches(`Bearer ${SECRET}`,""),false);
 // Same prefix, different length: no match, and no throw (timingSafeEqual needs equal lengths).
 assert.equal(bearerMatches(`Bearer ${SECRET}x`,SECRET),false);
 assert.equal(bearerMatches("Bearer short",SECRET),false);
 // Not a Bearer token at all, even if it contains the secret.
 assert.equal(bearerMatches(SECRET,SECRET),false);
 assert.equal(bearerMatches(`bearer ${SECRET}`,SECRET),false);
 assert.equal(bearerMatches(`Bearer  ${SECRET}`,SECRET),false);
 assert.equal(bearerMatches(`Bearer ${SECRET} `,SECRET),false);
});

test("isAdminRequest honours INGESTION_SECRET and nothing when it is unset",()=>{
 const prev=process.env.INGESTION_SECRET;
 try{
  process.env.INGESTION_SECRET=SECRET;
  assert.equal(isAdminRequest(req(`Bearer ${SECRET}`)),true);
  assert.equal(isAdminRequest(req("Bearer nope")),false);
  assert.equal(isAdminRequest(req(null)),false);
  delete process.env.INGESTION_SECRET;
  assert.equal(isAdminRequest(req(`Bearer ${SECRET}`)),false);
 }finally{process.env.INGESTION_SECRET=prev}
});

test("isAdminOrCronRequest also accepts CRON_SECRET, for the cron-called routes",()=>{
 const prevI=process.env.INGESTION_SECRET,prevC=process.env.CRON_SECRET;
 try{
  process.env.INGESTION_SECRET=SECRET;process.env.CRON_SECRET="test-cron-secret";
  assert.equal(isAdminOrCronRequest(req(`Bearer ${SECRET}`)),true);
  assert.equal(isAdminOrCronRequest(req("Bearer test-cron-secret")),true);
  assert.equal(isAdminOrCronRequest(req("Bearer nope")),false);
  assert.equal(isAdminOrCronRequest(req(null)),false);
  delete process.env.CRON_SECRET;
  assert.equal(isAdminOrCronRequest(req("Bearer test-cron-secret")),false);
  assert.equal(isAdminOrCronRequest(req(`Bearer ${SECRET}`)),true);
 }finally{process.env.INGESTION_SECRET=prevI;process.env.CRON_SECRET=prevC}
});

test("requireAdmin returns null when authed, a 401 otherwise",async()=>{
 const prev=process.env.INGESTION_SECRET;
 try{
  process.env.INGESTION_SECRET=SECRET;
  assert.equal(requireAdmin(req(`Bearer ${SECRET}`)),null);
  const denied=requireAdmin(req("Bearer nope"));
  assert.ok(denied);
  assert.equal(denied.status,401);
  assert.deepEqual(await denied.json(),{ok:false,error:"Unauthorized"});
  const missing=requireAdminOrCron(req(null));
  assert.ok(missing);
  assert.equal(missing.status,401);
 }finally{process.env.INGESTION_SECRET=prev}
});

test("requireAdmin says plainly when no admin secret is configured at all",async()=>{
 const prev=process.env.INGESTION_SECRET;
 try{
  delete process.env.INGESTION_SECRET;
  const denied=requireAdmin(req("Bearer anything"));
  assert.ok(denied);
  assert.equal(denied.status,503);
  assert.deepEqual(await denied.json(),{ok:false,error:"Admin is not configured on this server (INGESTION_SECRET is not set)"});
 }finally{process.env.INGESTION_SECRET=prev}
});

test("adminAuthHeader returns the header to forward, or null",()=>{
 const prevI=process.env.INGESTION_SECRET,prevC=process.env.CRON_SECRET;
 try{
  process.env.INGESTION_SECRET=SECRET;process.env.CRON_SECRET="test-cron-secret";
  assert.equal(adminAuthHeader(req(`Bearer ${SECRET}`)),`Bearer ${SECRET}`);
  assert.equal(adminAuthHeader(req("Bearer test-cron-secret")),"Bearer test-cron-secret");
  assert.equal(adminAuthHeader(req("Bearer nope")),null);
  assert.equal(adminAuthHeader(req(null)),null);
 }finally{process.env.INGESTION_SECRET=prevI;process.env.CRON_SECRET=prevC}
});
