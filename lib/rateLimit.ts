import {NextRequest,NextResponse} from "next/server";
import crypto from "node:crypto";
import {db} from "./db";
import {ensureSchema} from "./schema";
// Per-IP throttling for the anonymous write endpoints (report, track, community create/RSVP, email
// signup). Counters live in the rate_limits table (lib/schema.ts) — no new service, and the counts
// survive restarts and are shared across Vercel instances, unlike an in-memory map. One fixed
// one-hour window per endpoint: the limits are far above normal use (a household shares one IP, so
// signup and report stay tight while track stays loose), and a bot hammering one endpoint gets a
// 429 with Retry-After. If the counter itself fails (table not yet created, DB down) the request
// goes through — a broken limiter must never block a real visitor.
export const RATE_LIMITS={
 signup:{limit:5,windowSeconds:3600},
 report:{limit:10,windowSeconds:3600},
 communityCreate:{limit:10,windowSeconds:3600},
 rsvp:{limit:20,windowSeconds:3600},
 track:{limit:300,windowSeconds:3600},
} as const;
export type RateLimitName=keyof typeof RATE_LIMITS;

/** First address in x-forwarded-for (Vercel puts the visitor first, proxies after). */
export function clientIp(req:NextRequest):string{
 return (req.headers.get("x-forwarded-for")||"").split(",")[0].trim()||req.headers.get("x-real-ip")?.trim()||"unknown";
}
/** IPs are hashed before they touch the table — the counter key never stores a raw address. */
const ipKey=(name:RateLimitName,ip:string)=>`${name}:${crypto.createHash("sha256").update(ip).digest("hex")}`;

export type RateLimitHit={count:number;windowStart:Date};
export interface RateLimitStore{hit(key:string,windowSeconds:number):Promise<RateLimitHit>;prepare?():Promise<void>}
/** One atomic upsert: a new window starts at 1, otherwise the count grows in place, so concurrent
 *  requests from one IP can't slip past the limit between a read and a write. */
export const pgRateLimitStore:RateLimitStore={
 async prepare(){await ensureSchema()},
 async hit(key,windowSeconds){
  const {rows}=await db.query(`insert into rate_limits(key,count,window_start) values($1,1,now())
   on conflict (key) do update set count=case when rate_limits.window_start<=now()-($2||' seconds')::interval then 1 else rate_limits.count+1 end,
   window_start=case when rate_limits.window_start<=now()-($2||' seconds')::interval then now() else rate_limits.window_start end
   returning count,window_start`,[key,windowSeconds]);
  return {count:Number(rows[0].count),windowStart:new Date(rows[0].window_start)};
 },
};
/** In-memory store for tests — production always uses Postgres. The clock is injectable so tests
 *  can move past a window without waiting for it. */
export function createMemoryRateLimitStore(now:()=>number=()=>Date.now()):RateLimitStore{
 const rows=new Map<string,{count:number;windowStart:number}>();
 return {async hit(key,windowSeconds){
  const t=now(),row=rows.get(key);
  if(!row||t-row.windowStart>=windowSeconds*1000){rows.set(key,{count:1,windowStart:t});return {count:1,windowStart:new Date(t)}}
  row.count+=1;return {count:row.count,windowStart:new Date(row.windowStart)};
 }};
}
/** Pure window math, so the limit and the wait until it lifts are testable without a database. */
export function rateLimitDecision(hit:RateLimitHit,rule:{limit:number;windowSeconds:number},now=Date.now()){
 if(hit.count<=rule.limit)return {allowed:true,retryAfterSeconds:0};
 const retryAfterSeconds=Math.max(1,Math.ceil((hit.windowStart.getTime()+rule.windowSeconds*1000-now)/1000));
 return {allowed:false,retryAfterSeconds};
}
export async function checkRateLimit(req:NextRequest,name:RateLimitName,store:RateLimitStore=pgRateLimitStore){
 try{await store.prepare?.();return rateLimitDecision(await store.hit(ipKey(name,clientIp(req)),RATE_LIMITS[name].windowSeconds),RATE_LIMITS[name])}
 catch(e){console.warn(`rate limit check failed (${name}), allowing request:`,e instanceof Error?e.message:String(e));return {allowed:true,retryAfterSeconds:0}}
}
export function rateLimitedResponse(retryAfterSeconds:number){
 return NextResponse.json({ok:false,error:"Too many requests. Please wait a bit and try again."},{status:429,headers:{"Retry-After":String(retryAfterSeconds)}});
}
