import {db} from "./db";
import {ensureSchema} from "./schema";

// Mail health: when the last account email (verification, password reset, report) actually
// went out, and when one last failed and why. sendEmail (lib/email.ts) records every attempt
// here — one row, updated in place — and /api/db-health reads it back, so a silent mail
// outage shows up on the health surface within one failed send instead of running for days
// with no trace anywhere (Dec 26-30, 2026: the Resend key the app used had been deleted,
// every send failed, and the only symptom was users stuck on "couldn't send a fresh link").
// Only the recipient's domain is ever recorded — never a full address — and never the API
// key or anything from the email body (which carries the verification/reset token).

export type EmailHealth={lastSuccessAt:string|null,lastFailureAt:string|null,lastError:string|null};
export const emptyEmailHealth=():EmailHealth=>({lastSuccessAt:null,lastFailureAt:null,lastError:null});

/** Domain part of a recipient address ("Ana@Example.COM" -> "example.com"). Anything
 *  malformed records as "unknown" rather than letting raw input into the row or the log. */
export function recipientDomain(to:string):string{
 const raw=String(to||"");
 const domain=raw.slice(raw.lastIndexOf("@")+1).trim().toLowerCase();
 return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)?domain:"unknown";
}

/** Which kind of account email a subject belongs to, so logs and the health row can say
 *  "verify" / "reset" / "report" instead of quoting a subject line — report subjects
 *  carry visitor-written text that doesn't belong in either place. */
export function emailKind(subject:string):string{
 const s=String(subject||"");
 if(s.startsWith("Verify your GoToday"))return "verify";
 if(s.startsWith("Reset your GoToday"))return "reset";
 if(s.startsWith("GoToday report:"))return "report";
 return "email";
}

/** Short, safe summary of a failed Resend call: the HTTP status plus Resend's own error
 *  body, whitespace-collapsed and trimmed hard. Resend error bodies are their
 *  status/message JSON — they never contain our key — and the trim keeps a pathological
 *  body from bloating the health row or the log line. */
export function summarizeHttpFailure(status:number,body:string):string{
 const clean=String(body||"").replace(/\s+/g," ").trim().slice(0,200);
 return clean?`Resend HTTP ${status}: ${clean}`:`Resend HTTP ${status}`;
}

/** Short summary of a thrown send error (DNS, TLS, timeout — the call got no answer). */
export function summarizeThrownError(e:unknown):string{
 const msg=e instanceof Error?e.message:String(e);
 return `Resend request failed: ${msg.slice(0,200)}`;
}

const toIso=(v:unknown):string|null=>{
 if(v==null)return null;
 const d=v instanceof Date?v:new Date(String(v));
 return isNaN(d.getTime())?null:d.toISOString();
};

/** Shape one email_health row (or no row yet) into the object the health API exposes. */
export function emailHealthFromRow(row:any):EmailHealth{
 if(!row)return emptyEmailHealth();
 return {lastSuccessAt:toIso(row.last_success_at),lastFailureAt:toIso(row.last_failure_at),lastError:row.last_error?String(row.last_error):null};
}

export interface EmailHealthStore{
 recordSuccess(at:Date):Promise<void>;
 recordFailure(at:Date,error:string):Promise<void>;
 read():Promise<EmailHealth>;
 prepare?():Promise<void>;
}

/** Postgres store: the single email_health row (id=1), upserted per attempt. Mail volume
 *  is a handful of sends a day, so a write per attempt costs nothing and the row is
 *  always current. */
export const pgEmailHealthStore:EmailHealthStore={
 async prepare(){await ensureSchema()},
 async recordSuccess(at){
  await db.query(`insert into email_health(id,last_success_at) values(1,$1)
   on conflict (id) do update set last_success_at=excluded.last_success_at`,[at]);
 },
 async recordFailure(at,error){
  await db.query(`insert into email_health(id,last_failure_at,last_error) values(1,$1,$2)
   on conflict (id) do update set last_failure_at=excluded.last_failure_at,last_error=excluded.last_error`,[at,error]);
 },
 async read(){
  const {rows}=await db.query("select last_success_at,last_failure_at,last_error from email_health where id=1");
  return emailHealthFromRow(rows[0]);
 },
};

/** In-memory store for tests — production always uses Postgres. */
export function createMemoryEmailHealthStore():EmailHealthStore{
 let health=emptyEmailHealth();
 return {
  async recordSuccess(at){health={...health,lastSuccessAt:at.toISOString()}},
  async recordFailure(at,error){health={...health,lastFailureAt:at.toISOString(),lastError:error}},
  async read(){return health},
 };
}

// Production records through Postgres; tests swap in the memory store (the same
// injectable-store pattern as the rate limiter in lib/rateLimit.ts).
let activeStore:EmailHealthStore=pgEmailHealthStore;
export function setEmailHealthStore(store:EmailHealthStore|null){activeStore=store??pgEmailHealthStore}

/** Record one send outcome. Never throws: a broken recorder must not break sending
 *  (the rate limiter follows the same rule), so a recording failure lands in the
 *  server log as a warning and the send's own result stands. */
export async function recordEmailSuccess(at:Date=new Date()):Promise<void>{
 try{await activeStore.prepare?.();await activeStore.recordSuccess(at)}
 catch(e){console.warn("email health record (success) failed:",e instanceof Error?e.message:String(e))}
}
export async function recordEmailFailure(error:string,at:Date=new Date()):Promise<void>{
 try{await activeStore.prepare?.();await activeStore.recordFailure(at,error)}
 catch(e){console.warn("email health record (failure) failed:",e instanceof Error?e.message:String(e))}
}

/** The health object for /api/db-health. Never throws — an unreadable row reads as
 *  "no sends recorded yet", not as a health-check failure. */
export async function readEmailHealth():Promise<EmailHealth>{
 try{await activeStore.prepare?.();return await activeStore.read()}
 catch(e){console.warn("email health read failed:",e instanceof Error?e.message:String(e));return emptyEmailHealth()}
}
