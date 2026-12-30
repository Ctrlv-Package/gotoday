import test from "node:test";
import assert from "node:assert/strict";
import {createMemoryEmailHealthStore,emailHealthFromRow,emailKind,emptyEmailHealth,readEmailHealth,recipientDomain,recordEmailFailure,recordEmailSuccess,setEmailHealthStore,summarizeHttpFailure,summarizeThrownError} from "../lib/emailHealth";
import {sendEmail} from "../lib/email";

// The guardrail for the Dec 26-30, 2026 silent mail outage (the Resend key the app used
// had been deleted; every verification/reset send failed for four days and nothing logged
// it): every send attempt now records its outcome for /api/db-health, and every failure
// is logged with its evidence — status and Resend's response body — never the API key
// and never anything from the email body (which carries the token).

test("recipientDomain keeps only the domain, never the address",()=>{
 assert.equal(recipientDomain("ana@example.com"),"example.com");
 assert.equal(recipientDomain("Ana@Example.COM"),"example.com");
 assert.equal(recipientDomain("a.b+c@mail.yahoo.co.uk"),"mail.yahoo.co.uk");
 assert.equal(recipientDomain("not-an-address"),"unknown");
 assert.equal(recipientDomain(""),"unknown");
 assert.equal(recipientDomain("ana@nodot"),"unknown");
});

test("emailKind names the kind from the subject without quoting it",()=>{
 assert.equal(emailKind("Verify your GoToday account"),"verify");
 assert.equal(emailKind("Reset your GoToday password"),"reset");
 assert.equal(emailKind("GoToday report: Cancelled — Story Time"),"report");
 assert.equal(emailKind("Something else entirely"),"email");
 assert.equal(emailKind(""),"email");
});

test("failure summaries carry the status and Resend's body, trimmed hard",()=>{
 assert.equal(summarizeHttpFailure(401,'{"statusCode":401,"message":"API key is invalid"}'),
  'Resend HTTP 401: {"statusCode":401,"message":"API key is invalid"}');
 assert.equal(summarizeHttpFailure(500,""),"Resend HTTP 500");
 assert.equal(summarizeHttpFailure(429,"  too\n many\t requests "),"Resend HTTP 429: too many requests");
 const long=summarizeHttpFailure(500,"x".repeat(500));
 assert.equal(long.length,"Resend HTTP 500: ".length+200);
 assert.equal(summarizeThrownError(new Error("getaddrinfo ENOTFOUND api.resend.com")),
  "Resend request failed: getaddrinfo ENOTFOUND api.resend.com");
 assert.equal(summarizeThrownError("boom"),"Resend request failed: boom");
});

test("emailHealthFromRow shapes rows and tolerates none",()=>{
 assert.deepEqual(emailHealthFromRow(null),emptyEmailHealth());
 assert.deepEqual(emailHealthFromRow(undefined),{lastSuccessAt:null,lastFailureAt:null,lastError:null});
 const d=new Date("2026-12-30T15:00:00.000Z");
 assert.deepEqual(emailHealthFromRow({last_success_at:d,last_failure_at:null,last_error:"Resend HTTP 401"}),
  {lastSuccessAt:"2026-12-30T15:00:00.000Z",lastFailureAt:null,lastError:"Resend HTTP 401"});
 assert.deepEqual(emailHealthFromRow({last_success_at:"2026-12-30T15:00:00.000Z",last_failure_at:"junk",last_error:null}),
  {lastSuccessAt:"2026-12-30T15:00:00.000Z",lastFailureAt:null,lastError:null});
});

test("recorded outcomes read back through the store: last success and last failure stay apart",async()=>{
 const store=createMemoryEmailHealthStore();
 setEmailHealthStore(store);
 try{
  assert.deepEqual(await readEmailHealth(),{lastSuccessAt:null,lastFailureAt:null,lastError:null});
  await recordEmailFailure("Resend HTTP 401: API key is invalid",new Date("2026-12-30T10:00:00.000Z"));
  assert.deepEqual(await readEmailHealth(),
   {lastSuccessAt:null,lastFailureAt:"2026-12-30T10:00:00.000Z",lastError:"Resend HTTP 401: API key is invalid"});
  await recordEmailSuccess(new Date("2026-12-30T11:00:00.000Z"));
  // A later success does not erase the record of the last failure, and vice versa.
  assert.deepEqual(await readEmailHealth(),
   {lastSuccessAt:"2026-12-30T11:00:00.000Z",lastFailureAt:"2026-12-30T10:00:00.000Z",lastError:"Resend HTTP 401: API key is invalid"});
 }finally{setEmailHealthStore(null)}
});

// --- sendEmail end to end, with fetch stubbed and the memory store swapped in ---

const SENTINEL_KEY="re_test_sentinel_never_log_me";

function harness(fetchImpl:(url:any,init:any)=>Promise<any>){
 const store=createMemoryEmailHealthStore();
 const errors:string[]=[],fetches:any[]=[];
 const savedKey=process.env.RESEND_API_KEY,savedFetch=globalThis.fetch,savedError=console.error;
 setEmailHealthStore(store);
 globalThis.fetch=async(url:any,init:any)=>{fetches.push({url,init});return fetchImpl(url,init)};
 console.error=(...a:unknown[])=>{errors.push(a.map(String).join(" "))};
 return {store,errors,fetches,restore(){
  setEmailHealthStore(null);
  globalThis.fetch=savedFetch;console.error=savedError;
  if(savedKey===undefined)delete process.env.RESEND_API_KEY;else process.env.RESEND_API_KEY=savedKey;
 }};
}

test("sendEmail success records the success and logs nothing",async()=>{
 const h=harness(async()=>({ok:true,status:200,text:async()=>""}));
 try{
  process.env.RESEND_API_KEY=SENTINEL_KEY;
  assert.equal(await sendEmail("ana@example.com","Verify your GoToday account","<p>hi</p>"),true);
  assert.equal(h.fetches.length,1);
  assert.equal(h.errors.length,0);
  const health=await h.store.read();
  assert.ok(health.lastSuccessAt);assert.equal(health.lastFailureAt,null);assert.equal(health.lastError,null);
 }finally{h.restore()}
});

test("sendEmail logs and records a Resend rejection — status and body, never the key",async()=>{
 const h=harness(async()=>({ok:false,status:401,text:async()=>'{"statusCode":401,"message":"API key is invalid","name":"validation_error"}'}));
 try{
  process.env.RESEND_API_KEY=SENTINEL_KEY;
  assert.equal(await sendEmail("ana@example.com","Verify your GoToday account","<p>token stuff</p>"),false);
  assert.equal(h.errors.length,1);
  assert.ok(h.errors[0].includes("kind=verify"));
  assert.ok(h.errors[0].includes("domain=example.com"));
  assert.ok(h.errors[0].includes("Resend HTTP 401"));
  assert.ok(h.errors[0].includes("API key is invalid"));
  assert.ok(!h.errors[0].includes(SENTINEL_KEY),"the log must never contain the API key");
  assert.ok(!h.errors[0].includes("token stuff"),"the log must never contain the email body");
  const health=await h.store.read();
  assert.equal(health.lastSuccessAt,null);
  assert.ok(health.lastFailureAt);
  assert.ok(health.lastError?.includes("Resend HTTP 401"));
  assert.ok(!health.lastError?.includes(SENTINEL_KEY));
 }finally{h.restore()}
});

test("sendEmail logs and records a network failure (no answer from Resend)",async()=>{
 const h=harness(async()=>{throw new Error("getaddrinfo ENOTFOUND api.resend.com")});
 try{
  process.env.RESEND_API_KEY=SENTINEL_KEY;
  assert.equal(await sendEmail("ana@example.com","Reset your GoToday password","<p>hi</p>"),false);
  assert.equal(h.errors.length,1);
  assert.ok(h.errors[0].includes("kind=reset"));
  assert.ok(h.errors[0].includes("ENOTFOUND"));
  const health=await h.store.read();
  assert.ok(health.lastError?.includes("Resend request failed"));
 }finally{h.restore()}
});

test("sendEmail with no key configured fails before any fetch, and the failure is recorded",async()=>{
 const h=harness(async()=>({ok:true,status:200,text:async()=>""}));
 try{
  delete process.env.RESEND_API_KEY;
  assert.equal(await sendEmail("ana@example.com","Verify your GoToday account","<p>hi</p>"),false);
  assert.equal(h.fetches.length,0);
  assert.equal(h.errors.length,1);
  assert.ok(h.errors[0].includes("RESEND_API_KEY is not set"));
  const health=await h.store.read();
  assert.equal(health.lastError,"RESEND_API_KEY is not set");
 }finally{h.restore()}
});
