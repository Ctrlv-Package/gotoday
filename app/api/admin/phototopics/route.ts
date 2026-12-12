import {NextRequest,NextResponse} from "next/server";
import {requireAdmin} from "../../../../lib/adminAuth";
import {db} from "../../../../lib/db";
import {decidePending,decidedTopics} from "../../../../lib/photoTopic";
export const dynamic="force-dynamic";
export const maxDuration=300;
// GET: how many titles have a photo type decided, counts per type, and a sample to review. ?q= filters the sample.
export async function GET(req:NextRequest){
 const denied=requireAdmin(req);if(denied)return denied;
 const m=await decidedTopics();const counts:Record<string,number>={};for(const v of m.values())counts[v]=(counts[v]||0)+1;
 const q=(req.nextUrl.searchParams.get("q")||"").toLowerCase();
 const sample=(await db.query("select key,topic from photo_topics where ($1='' or key like '%'||$1||'%' or topic=$1) order by at desc limit 400",[q])).rows;
 return NextResponse.json({ok:true,decided:m.size,counts,sample});
}
// POST ?run=N: read up to N batches (40 titles each) of upcoming events not decided yet.
export async function POST(req:NextRequest){
 const denied=requireAdmin(req);if(denied)return denied;
 const n=Math.min(40,Math.max(1,Number(req.nextUrl.searchParams.get("run"))||10));
 return NextResponse.json({ok:true,...await decidePending(n,req.nextUrl.searchParams.get("model")||undefined)});
}
