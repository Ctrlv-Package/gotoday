import test from "node:test";
import assert from "node:assert/strict";
import {NextRequest} from "next/server";
import {RATE_LIMITS,checkRateLimit,clientIp,createMemoryRateLimitStore,rateLimitDecision,rateLimitedResponse} from "../lib/rateLimit";

const req=(ip:string)=>new NextRequest("http://localhost/api/report",{headers:{"x-forwarded-for":`${ip}, 10.0.0.1`}});

test("clientIp takes the first forwarded address, then x-real-ip, then unknown",()=>{
 assert.equal(clientIp(req("203.0.113.7")),"203.0.113.7");
 assert.equal(clientIp(new NextRequest("http://localhost/",{headers:{"x-real-ip":"198.51.100.2"}})),"198.51.100.2");
 assert.equal(clientIp(new NextRequest("http://localhost/")),"unknown");
});

test("the in-memory counter restarts when the window passes",async()=>{
 let now=1_000_000;
 const store=createMemoryRateLimitStore(()=>now);
 const first=await store.hit("k",60);
 assert.equal(first.count,1);
 assert.equal((await store.hit("k",60)).count,2);
 now+=60_000; // exactly one window later: a fresh window starts at 1
 assert.equal((await store.hit("k",60)).count,1);
});

test("the decision allows up to the limit and reports the wait once over it",()=>{
 const rule={limit:3,windowSeconds:3600},start=new Date(1_000_000);
 assert.deepEqual(rateLimitDecision({count:3,windowStart:start},rule,1_000_000),{allowed:true,retryAfterSeconds:0});
 const over=rateLimitDecision({count:4,windowStart:start},rule,1_000_000+1_800_000);
 assert.equal(over.allowed,false);
 assert.equal(over.retryAfterSeconds,1800); // half the hour-long window is left
});

test("repeated calls from one IP get limited while other IPs are unaffected",async()=>{
 const store=createMemoryRateLimitStore();
 const fromA=req("203.0.113.7"),fromB=req("198.51.100.2");
 for(let i=0;i<RATE_LIMITS.report.limit;i++){
  assert.equal((await checkRateLimit(fromA,"report",store)).allowed,true,`call ${i+1} from A should pass`);
 }
 const limited=await checkRateLimit(fromA,"report",store);
 assert.equal(limited.allowed,false);
 assert.ok(limited.retryAfterSeconds>0&&limited.retryAfterSeconds<=3600);
 assert.equal((await checkRateLimit(fromB,"report",store)).allowed,true); // a different IP is untouched
 assert.equal((await checkRateLimit(fromA,"track",store)).allowed,true); // and so is another endpoint
});

test("a broken counter fails open instead of blocking a real visitor",async()=>{
 const broken={async hit(){throw new Error("db down")}};
 assert.equal((await checkRateLimit(req("203.0.113.7"),"report",broken)).allowed,true);
});

test("the limited response is a 429 with Retry-After and a plain message",async()=>{
 const r=rateLimitedResponse(600);
 assert.equal(r.status,429);
 assert.equal(r.headers.get("Retry-After"),"600");
 assert.deepEqual(await r.json(),{ok:false,error:"Too many requests. Please wait a bit and try again."});
});
