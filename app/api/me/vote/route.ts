import {NextRequest,NextResponse} from "next/server";
import {currentUser} from "../../../../lib/auth";
import {db} from "../../../../lib/db";
import {ensureSchema} from "../../../../lib/schema";
import {parseId} from "../../../../lib/event-detail";
import {seriesOf} from "../../../../lib/series";
import {DEFAULT_TZ} from "../../../../lib/time";
import {parseVoteInput,publicVerdict,voteWindow} from "../../../../lib/votes";
export const dynamic="force-dynamic";
// POST {id:"db-123",vote:1|-1,tags?:string[]} — "I'm here: is it worth it?", asked only
// while the event is on (lib/votes.ts voteWindow: from half an hour before the start to
// an hour after the end). Sign-in only, like saving and reporting. One vote per person
// per occurrence; voting again inside the window changes it. The window is enforced
// here, not just by hiding the buttons — an early or late vote is refused. The answer
// carries the *public* verdict: below 3 votes publicVerdict is null and the counts
// stay on the server, so a lone vote can never be read back as a score.
export async function POST(req:NextRequest){
 const u=await currentUser().catch(()=>null);
 if(!u)return NextResponse.json({ok:false,error:"Sign in to say whether it's worth it"},{status:401});
 const b=await req.json().catch(()=>({}));
 const n=parseId(String(b.id||""));
 if(!n)return NextResponse.json({ok:false,error:"No event"},{status:400});
 const parsed=parseVoteInput(b.vote,b.tags);
 if(!parsed)return NextResponse.json({ok:false,error:"Pick worth it or not worth it"},{status:400});
 await ensureSchema();
 const ev=(await db.query("select start_at,end_at,timezone,local_date::text as local_date from events where id=$1 and status='active'",[n])).rows[0];
 if(!ev)return NextResponse.json({ok:false,error:"No event"},{status:404});
 const start=new Date(ev.start_at),end=ev.end_at?new Date(ev.end_at):null;
 const w=voteWindow({start,end,tz:ev.timezone||DEFAULT_TZ},new Date());
 if(w.phase!=="live")return NextResponse.json({ok:false,error:w.phase==="before"?"Voting opens when the event starts":"Voting closed when the event ended"},{status:403});
 const series=await seriesOf(n).catch(()=>null);
 await db.query(`insert into event_votes(user_id,event_id,series_id,event_date,vote,tags) values($1,$2,$3,$4::date,$5,$6)
  on conflict(user_id,event_id) do update set vote=excluded.vote,tags=excluded.tags,series_id=excluded.series_id,event_date=excluded.event_date,updated_at=now()`,
  [u.id,n,series,ev.local_date,parsed.vote,parsed.tags]);
 const agg=(await db.query("select vote,count(*)::int as n from event_votes where event_id=$1 group by vote",[n])).rows;
 let up=0,down=0;
 for(const r of agg){if(Number(r.vote)===1)up=Number(r.n);else if(Number(r.vote)===-1)down=Number(r.n)}
 return NextResponse.json({ok:true,yourVote:parsed.vote,yourTags:parsed.tags,verdict:publicVerdict(up,down)});
}
