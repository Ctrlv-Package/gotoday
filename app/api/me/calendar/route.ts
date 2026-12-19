import {NextRequest,NextResponse} from "next/server";
import {currentUser,calendarToken} from "../../../../lib/auth";
import {db} from "../../../../lib/db";
import {calendarStatus,CAL_APPS} from "../../../../lib/me";
export const dynamic="force-dynamic";
// GET: is a calendar app reading this person's GoToday calendar yet? (Shown as "Connected to Google Calendar".)
export async function GET(){
 const u=await currentUser();if(!u)return NextResponse.json({ok:false},{status:401});
 return NextResponse.json({ok:true,...await calendarStatus(u.id)},{headers:{"cache-control":"no-store"}});
}
// POST {clicked:"Google Calendar"}: they tapped an "Add to …" button, or flipped its switch on. POST {clicked:null}:
// they flipped the switch off while waiting — the add is cancelled. POST {reset:true}: replace the private link.
// POST {app:"Apple Calendar", enabled:false}: pause sync to just that app — the feed serves it an empty calendar,
// other apps keep syncing. POST {app, enabled:true}: back on. POST {enabled:false}: the old master switch —
// still honored as an all-off override, but no longer shown in the UI.
export async function POST(req:NextRequest){
 const u=await currentUser();if(!u)return NextResponse.json({ok:false},{status:401});
 const b=await req.json().catch(()=>({}));
 if(typeof b.app==="string"&&typeof b.enabled==="boolean"){
  const app=b.app;
  if(!(CAL_APPS as readonly string[]).includes(app))return NextResponse.json({ok:false},{status:400});
  const r=await db.query(b.enabled
   ?"update users set cal_disabled=array_remove(coalesce(cal_disabled,'{}'),$1) where id=$2 returning coalesce(cal_disabled,'{}') as disabled"
   :"update users set cal_disabled=(case when $1=any(coalesce(cal_disabled,'{}')) then cal_disabled else array_append(coalesce(cal_disabled,'{}'),$1) end) where id=$2 returning coalesce(cal_disabled,'{}') as disabled",
   [app,u.id]);
  return NextResponse.json({ok:true,app,enabled:b.enabled,disabled:r.rows[0]?.disabled||[]});
 }
 if(typeof b.enabled==="boolean"){
  await db.query("update users set cal_enabled=$1 where id=$2",[b.enabled,u.id]);
  return NextResponse.json({ok:true,enabled:b.enabled});
 }
 if("clicked" in b){
  if(b.clicked)await db.query("update users set cal_clicked_at=now(),cal_clicked=$1 where id=$2",[String(b.clicked).slice(0,40),u.id]);
  else await db.query("update users set cal_clicked_at=null,cal_clicked=null where id=$1",[u.id]);   // flipping the switch off while waiting cancels the add
  return NextResponse.json({ok:true});
 }
 const t=await calendarToken(u,true);
 await db.query("update users set cal_fetched_at=null,cal_client=null where id=$1",[u.id]);
 await db.query("delete from calendar_clients where user_id=$1",[u.id]);   // the old link no longer works anywhere
 return NextResponse.json({ok:true,token:t});
}
