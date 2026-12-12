// POST /api/admin/reread {id:"db-123"} (Bearer <redacted>): re-read an already-ingested event's
// official page and fill its "Good to know" note from what the page states (proof of residency, an ID,
// an age limit, tickets/registration required). Nothing is written when the page states no
// requirement, and an existing note is left alone. One row only — other dates of the same event
// re-read on their own runs, and the next ingest keeps a stored note when it finds none.
import {NextRequest,NextResponse} from "next/server";
import {db} from "../../../../lib/db";
import {ensureSchema} from "../../../../lib/schema";
import {fetchRetry} from "../../../../lib/http";
import {extractGoodToKnow} from "../../../../lib/goodToKnow";
export const dynamic="force-dynamic";
const authed=(req:NextRequest)=>{const s=process.env.INGESTION_SECRET;return !!s&&req.headers.get("authorization")===`Bearer ${s}`};
const HEADERS={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
 "Accept":"text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8","Accept-Language":"en-US,en;q=0.9"};
export async function POST(req:NextRequest){
 if(!authed(req))return NextResponse.json({ok:false,error:"Unauthorized"},{status:401});
 const b:any=await req.json().catch(()=>({}));const id=Number(String(b?.id||"").replace(/^db-/,""));
 if(!id)return NextResponse.json({ok:false,error:"id required"},{status:400});
 await ensureSchema();
 const ev=(await db.query("select id,title,official_url,good_to_know from events where id=$1",[id])).rows[0];
 if(!ev)return NextResponse.json({ok:false,error:"no such event"},{status:404});
 if(!/^https?:\/\//.test(ev.official_url||""))return NextResponse.json({ok:false,error:"event has no official page"},{status:400});
 const r=await fetchRetry(ev.official_url,{headers:HEADERS,cache:"no-store"},1).catch(()=>null);
 if(!r||!r.ok)return NextResponse.json({ok:false,error:`couldn't open the official page (HTTP ${r?.status||"?"})`},{status:502});
 const note=extractGoodToKnow(await r.text());
 if(!note)return NextResponse.json({ok:true,event:ev.title,found:false,goodToKnow:ev.good_to_know||null});
 await db.query("update events set good_to_know=$1,updated_at=now() where id=$2",[note,id]);
 return NextResponse.json({ok:true,event:ev.title,found:true,goodToKnow:note});
}
