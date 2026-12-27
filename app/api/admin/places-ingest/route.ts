// Admin control for the automated places ingestion pipeline (Dec 27, 2026).
// GET  /api/admin/places-ingest -> the candidate queue, the recent runs and the
//   status counts (what the pipeline has seen, published and flagged).
// POST /api/admin/places-ingest {step} -> run one step ("mine", "verify",
//   "reverify", or "all") for the South Florida pilot. Each run is capped at
//   240 seconds, inside this route's 300-second max duration, and every run is
//   logged in place_ingest_runs. No per-place confirmation: the pipeline
//   verifies and publishes on its own; the queue is for watching, not approving.
import {NextRequest,NextResponse} from "next/server";
import {requireAdmin} from "../../../../lib/adminAuth";
import {db} from "../../../../lib/db";
import {ensureSchema} from "../../../../lib/schema";
import {PILOT_AREA,MAX_VERIFY_PER_RUN,runPlacesIngest} from "../../../../lib/placesIngest";
export const dynamic="force-dynamic";
export const maxDuration=300;

export async function GET(req:NextRequest){
 const denied=requireAdmin(req);if(denied)return denied;
 await ensureSchema();
 const counts=(await db.query("select status,count(*)::int as n from place_candidates group by status").catch(()=>({rows:[]}))).rows;
 const candidates=(await db.query(`select id,source_key,source_name,title,place_name,town,website,source_url,category,status,reason,first_seen,last_seen
  from place_candidates order by first_seen desc limit 100`).catch(()=>({rows:[]}))).rows;
 const runs=(await db.query(`select id,trigger,step,area,mined,verified,published,failed,notes,started_at,finished_at
  from place_ingest_runs order by started_at desc limit 10`).catch(()=>({rows:[]}))).rows;
 const published=(await db.query("select count(*)::int as n from attractions where status='published'").catch(()=>({rows:[{n:0}]}))).rows[0];
 return NextResponse.json({ok:true,area:PILOT_AREA,
  counts:counts.map((r:any)=>({status:r.status,n:Number(r.n)})),
  published:Number(published?.n||0),
  candidates:candidates.map((r:any)=>({id:Number(r.id),sourceKey:r.source_key,sourceName:r.source_name,title:r.title,
   placeName:r.place_name,town:r.town,website:r.website,sourceUrl:r.source_url,category:r.category,
   status:r.status,reason:r.reason,firstSeen:r.first_seen,lastSeen:r.last_seen})),
  runs:runs.map((r:any)=>({id:Number(r.id),trigger:r.trigger,step:r.step,area:r.area,mined:Number(r.mined||0),
   verified:Number(r.verified||0),published:Number(r.published||0),failed:Number(r.failed||0),
   notes:r.notes,startedAt:r.started_at,finishedAt:r.finished_at}))});
}

export async function POST(req:NextRequest){
 const denied=requireAdmin(req);if(denied)return denied;
 let b:any;try{b=await req.json()}catch{return NextResponse.json({ok:false,error:"Invalid JSON"},{status:400})}
 const stepRaw=String(b?.step||"all");
 if(!["mine","verify","reverify","all"].includes(stepRaw))return NextResponse.json({ok:false,error:"step must be mine, verify, reverify or all"},{status:400});
 const limit=Math.max(1,Math.min(25,Number(b?.limit)||MAX_VERIFY_PER_RUN));
 const result=await runPlacesIngest(stepRaw as "mine"|"verify"|"reverify"|"all",PILOT_AREA,{limit,trigger:"manual"});
 if(!result.ok)return NextResponse.json({ok:false,error:result.error},{status:400});
 // The summary already carries ok:true — return it as is (spreading it over
 // a second ok was one of the type errors that failed the first build).
 return NextResponse.json(result);
}
