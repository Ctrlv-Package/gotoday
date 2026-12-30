import {NextRequest,NextResponse} from "next/server";
import {currentUser} from "../../../../lib/auth";
import {db} from "../../../../lib/db";
import {parseId} from "../../../../lib/event-detail";
export const dynamic="force-dynamic";
// POST {id:"db-123",date:"2027-01-10"}: the person tapped Calendar and picked this day —
// remember it, so that day (and only that day) joins their GoToday calendar feed.
// POST {…,on:false} takes that day back off. Saving an event never writes here: the
// heart and the calendar are two different actions (Dec 30, 2026).
export async function POST(req:NextRequest){
 const u=await currentUser();if(!u)return NextResponse.json({ok:false,error:"Sign in first"},{status:401});
 const b=await req.json().catch(()=>({}));
 const id=parseId(String(b.id||""));
 const date=String(b.date||"");
 if(!id||!/^\d{4}-\d{2}-\d{2}$/.test(date))return NextResponse.json({ok:false,error:"No event or day"},{status:400});
 if(b.on===false)await db.query("delete from calendar_adds where user_id=$1 and event_id=$2 and on_date=$3::date",[u.id,id,date]);
 else await db.query("insert into calendar_adds(user_id,event_id,on_date) select $1,$2,$3::date where exists(select 1 from events where id=$2) on conflict do nothing",[u.id,id,date]);
 return NextResponse.json({ok:true});
}
