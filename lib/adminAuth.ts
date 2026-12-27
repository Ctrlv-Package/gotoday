// Admin / ingestion auth: one shared check for every protected route.
//
// Every admin route (app/api/admin/*) plus /api/ingest, /api/ingest/push,
// /api/ingest/report and /api/digest used to re-implement the same inline
// check — `req.headers.get("authorization") !== `Bearer ${secret}`` with a
// plain !==, which leaks the secret through timing and lets a future route
// silently forget the check. All of them go through here now.
//
// Same header, same secret, same behaviour for legitimate callers: a request
// is admin when its Authorization header is exactly `Bearer $INGESTION_SECRET`
// (or, where Vercel Cron calls in, `Bearer $CRON_SECRET`). When the secret
// isn't configured, nothing is accepted. The compare itself is timing-safe
// (node:crypto timingSafeEqual, same pattern as verifyPassword in lib/auth.ts).
//
// No next/server import on purpose: this module only needs node:crypto plus
// the global Response, so it stays importable from plain node:test tests.
import {timingSafeEqual} from "node:crypto";

// Anything with a Headers-like get(): a NextRequest, or a stub in tests.
export type AuthedRequest={headers:{get(name:string):string|null}};

/** Timing-safe check of one Authorization header against one secret. False
 *  when the secret isn't set, the header is missing, or they differ — including
 *  a different-length value, which timingSafeEqual would throw on. */
export function bearerMatches(header:string|null,secret:string|undefined|null):boolean{
 if(!secret||!header)return false;
 const want=`Bearer ${secret}`;
 const a=Buffer.from(header),b=Buffer.from(want);
 return a.length===b.length&&timingSafeEqual(a,b);
}

/** True when the request carries the admin secret. */
export function isAdminRequest(req:AuthedRequest):boolean{
 return bearerMatches(req.headers.get("authorization"),process.env.INGESTION_SECRET);
}

/** True when the request carries the admin secret or the Vercel Cron secret
 *  (cron jobs call /api/ingest and /api/digest with CRON_SECRET). */
export function isAdminOrCronRequest(req:AuthedRequest):boolean{
 const h=req.headers.get("authorization");
 return bearerMatches(h,process.env.INGESTION_SECRET)||bearerMatches(h,process.env.CRON_SECRET);
}

/** The Authorization header to forward when the caller is admin or cron, else
 *  null. /api/ingest fans out to itself once per source and forwards the
 *  caller's header, so it needs the value, not just a yes/no. */
export function adminAuthHeader(req:AuthedRequest):string|null{
 const h=req.headers.get("authorization");
 return isAdminOrCronRequest(req)?h:null;
}

const UNAUTHORIZED={ok:false,error:"Unauthorized"} as const;
// When the server has no admin secret at all, say so plainly instead of
// "Unauthorized": a wrong secret and a missing secret are different problems
// (the box's .env.local lost INGESTION_SECRET on the Dec 2026 Hetzner cutover
// — the page said "Unauthorized" either way, and nothing said which). The
// message names the variable, never the value.
const NOT_CONFIGURED={ok:false,error:"Admin is not configured on this server (INGESTION_SECRET is not set)"} as const;

/** The 401 for a caller that isn't admin. Routes use it as:
 *    const denied=requireAdmin(req); if(denied)return denied;
 *  Returns null for an authorized caller. */
// Response.json is the global one, so this stays a plain Response — a valid
// return from a Next.js route handler, same body and status as before.
export function requireAdmin(req:AuthedRequest):Response|null{
 if(!process.env.INGESTION_SECRET)return Response.json(NOT_CONFIGURED,{status:503});
 return isAdminRequest(req)?null:Response.json(UNAUTHORIZED,{status:401});
}

/** requireAdmin, but the Vercel Cron secret counts too. */
export function requireAdminOrCron(req:AuthedRequest):Response|null{
 return isAdminOrCronRequest(req)?null:Response.json(UNAUTHORIZED,{status:401});
}
