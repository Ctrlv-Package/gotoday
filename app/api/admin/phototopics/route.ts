import {NextRequest,NextResponse} from "next/server";
import {requireAdmin} from "../../../../lib/adminAuth";
import {db} from "../../../../lib/db";
import {decidePending,decidedTopics,redecideKeys,redecideStaleTopics} from "../../../../lib/photoTopic";
import {borrowedDecisions,mismatchedDecisions} from "../../../../lib/stockPhotos";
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
// POST ?redecide=borrowed: fresh-read titles whose card photo is a NEXT-hop borrow the keyword rules
// disagree with (a wrong early decision the borrow exposes). POST ?redecide=stale: fresh-read decisions
// naming a topic the list no longer has. POST ?redecide-topic=<key>: fresh-read titles the keywords
// place in <key> but the AI decided otherwise — the migration after a topic is added (civic).
// Re-decision is admin-triggered, never automatic in ingest: each re-read costs a free-tier AI call,
// and a re-read that returns the same topic must not loop.
export async function POST(req:NextRequest){
 const denied=requireAdmin(req);if(denied)return denied;
 const p=req.nextUrl.searchParams,model=p.get("model")||undefined;
 const topic=p.get("redecide-topic");
 if(topic){const keys=await mismatchedDecisions(topic,40);return NextResponse.json({ok:true,mode:`topic:${topic}`,keys,...await redecideKeys(keys,model)});}
 const mode=p.get("redecide");
 if(mode==="borrowed"){const keys=await borrowedDecisions(40);return NextResponse.json({ok:true,mode,keys,...await redecideKeys(keys,model)});}
 if(mode==="stale")return NextResponse.json({ok:true,mode,...await redecideStaleTopics(model)});
 const n=Math.min(40,Math.max(1,Number(p.get("run"))||10));
 return NextResponse.json({ok:true,...await decidePending(n,model)});
}
