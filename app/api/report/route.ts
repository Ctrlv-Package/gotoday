import {NextRequest,NextResponse} from "next/server";
import {db} from "../../../lib/db";
import {ensureSchema} from "../../../lib/schema";
import {validateReport} from "../../../lib/reports";
import {checkRateLimit,rateLimitedResponse} from "../../../lib/rateLimit";
import {reportEmail,sendEmail} from "../../../lib/email";
import {currentUser} from "../../../lib/auth";
export const dynamic="force-dynamic";
// POST /api/report (kind: "listing"|"community", id, reason, note?)
//
// Listing reports are Pedro's process (Dec 31, 2026): reporting needs an account (the same
// rule as saving — a guest is sent to sign in by the button, and a session that ends
// mid-report gets a 401 here), a report never changes the listing, and it resolves itself at
// the next ingestion run of the event's source, which re-reads the event fresh and closes
// the report from what it found (lib/reports.ts resolveReportOutcome). One open report per
// person per event: reporting again updates the open one's reason and note instead of
// stacking a second row. Different people may each report the same event.
// Community-event reports keep the older anonymous flow — a community event has no source
// to re-check against, so those wait for a person in /admin, and a repeat of the same open
// report within a day is silently dropped.
// Either way the site contact gets at most one email a day per event + reason, so a busy
// event can't flood the inbox, and a failed email never fails the report itself.
export async function POST(req:NextRequest){
 const b=await req.json().catch(()=>({}));
 const v=validateReport(b.kind,b.id,b.reason,b.note);
 if("error" in v)return NextResponse.json({ok:false,error:v.error},{status:400});
 const user=v.kind==="listing"?await currentUser().catch(()=>null):null;
 if(v.kind==="listing"&&!user)return NextResponse.json({ok:false,error:"Sign in to report a problem with an event."},{status:401});
 const limited=await checkRateLimit(req,"report");
 if(!limited.allowed)return rateLimitedResponse(limited.retryAfterSeconds);
 try{
  await ensureSchema();
  const table=v.kind==="listing"?"events":"community_events";
  const ex=await db.query(`select id,title${v.kind==="community"?",share_token":""} from ${table} where id=$1${v.kind==="community"?" and status<>'deleted'":""}`,[v.id]);
  if(!ex.rowCount)return NextResponse.json({ok:false,error:"Unknown event."},{status:404});
  let emailed=false;
  if(v.kind==="listing"){
   const open=(await db.query("select id from event_reports where kind='listing' and event_id=$1 and user_id=$2 and status='open' limit 1",[v.id,user!.id])).rows[0];
   if(open){
    await db.query("update event_reports set reason=$1,note=$2 where id=$3",[v.reason,v.note||null,open.id]);
    return NextResponse.json({ok:true});
   }
   const prior=await db.query(`select id from event_reports where kind='listing' and event_id=$1 and reason=$2 and created_at>now()-interval '1 day' limit 1`,[v.id,v.reason]);
   await db.query(`insert into event_reports(kind,event_id,reason,note,user_id) values($1,$2,$3,$4,$5)`,[v.kind,v.id,v.reason,v.note||null,user!.id]);
   emailed=!prior.rowCount;
  }else{
   const dup=await db.query(`select id from event_reports where kind=$1 and event_id=$2 and reason=$3 and status='open' and created_at>now()-interval '1 day' limit 1`,[v.kind,v.id,v.reason]);
   if(dup.rowCount)return NextResponse.json({ok:true});
   await db.query(`insert into event_reports(kind,event_id,reason,note) values($1,$2,$3,$4)`,[v.kind,v.id,v.reason,v.note||null]);
   emailed=true;
  }
  if(emailed){
   const row=ex.rows[0],link=v.kind==="listing"?`https://www.mygotoday.com/events/db-${v.id}`:row.share_token?`https://www.mygotoday.com/e/${row.share_token}`:null;
   const m=reportEmail(row.title||"Unknown event",link,v.reason,v.note);
   // hello@mygotoday.com is not a mailbox — reports go to the owner's Gmail for now.
   await sendEmail("mygotoday@gmail.com",m.subject,m.html).catch(()=>false);
  }
  return NextResponse.json({ok:true});
 }catch{
  return NextResponse.json({ok:false,error:"Couldn't send the report. Please try again."},{status:500});
 }
}
