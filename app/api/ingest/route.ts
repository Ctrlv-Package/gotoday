import {refreshRepeating} from "../../../lib/community";
import {drainRegeo} from "../../../lib/regeo";
import {adminAuthHeader} from "../../../lib/adminAuth";
import {decidePending} from "../../../lib/photoTopic";
import {NextRequest,NextResponse} from "next/server";
import {persistIngestion} from "../../../lib/ingestion/persist";
import {activeSources} from "../../../lib/ingestion/registry";
import {db} from "../../../lib/db";
import {cityCoords} from "../../../lib/ingestion/geocode";
import {assignSeries} from "../../../lib/series";
import {purgeImages} from "../../../lib/images";
import {buildLibrary,redecideAutoBounded} from "../../../lib/stockPhotos";
import {backfillEventPhotos,backfillMissingPhotos} from "../../../lib/photoBackfill";
import {backfillWeekendBroward} from "../../../lib/weekendBrowardBackfill";
import {rereadSweep} from "../../../lib/reread";
import {ensureSchema} from "../../../lib/schema";
import {isMiddayIngest} from "../../../lib/ingestion/midday";
// Call the site by its public address: a scheduled run may arrive on an internal Vercel URL that
// deployment protection blocks for the per-source calls below.
const SITE=(process.env.NEXT_PUBLIC_SITE_URL||"https://www.mygotoday.com").replace(/\/$/,"");
export const dynamic="force-dynamic";
export const maxDuration=300;

function ymd(d:Date){return d.toISOString().slice(0,10)}
// Manual runs use INGESTION_SECRET; Vercel Cron sends "Bearer $CRON_SECRET" automatically.
// The header itself is returned so run() can forward it to the per-source calls below.
function authHeader(req:NextRequest){
 return adminAuthHeader(req);
}

// With ?source=<name>: ingest that one source in this invocation.
// Without: fan out — call this endpoint once per source (each its own function with its own time
// limit), 4 at a time, and return every source's summary.
async function run(req:NextRequest){
 const auth=authHeader(req);
 if(!auth)return NextResponse.json({ok:false,error:"Unauthorized"},{status:401});
 const now=new Date(),end=new Date(now);end.setUTCDate(end.getUTCDate()+30);
 const only=req.nextUrl.searchParams.get("source");
 try{
  if(only)return NextResponse.json({ok:true,startDate:ymd(now),endDate:ymd(end),sources:await persistIngestion(ymd(now),ymd(end),only)});
  // Instagram accounts (100+) are run one by one by the GitHub job (scripts/remote-ingest.ts), which asks for the list here.
  // Website sources whose last try failed with a network block: the GitHub job retries them from its own computers.
  if(req.nextUrl.searchParams.get("list")==="fallback"){
   const {rows}=await db.query(`select name from sources where last_error_at is not null and (last_success_at is null or last_error_at>last_success_at)
     and last_error ~* '(network error|timeout|http 403|http 429|econnreset|fetch failed)'`);
   const failing=new Set(rows.map((r:any)=>r.name));
   return NextResponse.json({ok:true,sources:(await activeSources()).filter(s=>failing.has(s.name)&&s.platform!=="instagram"&&s.platform!=="ticketmaster").map(s=>s.name)});
  }
  // Instagram accounts share Meta's hourly call budget, and a run stops when it's used up. Stalest first, so the
  // accounts that waited longest go next time — not the same end of the alphabet waiting every run.
  // Website sources not refreshed in N hours: the GitHub job runs them one by one, so every area stays fresh even
  // when there are more sources than fit in one site run.
  if(req.nextUrl.searchParams.get("list")==="stale"){
   const hours=Math.max(1,Math.min(48,Number(req.nextUrl.searchParams.get("hours"))||6));
   const {rows}=await db.query("select name,last_success_at from sources");const last=new Map(rows.map((r:any)=>[r.name,r.last_success_at?new Date(r.last_success_at).getTime():0]));
   const cut=Date.now()-hours*3600e3;
   const names=(await activeSources()).filter(s=>s.platform!=="instagram"&&(last.get(s.name)??0)<cut).map(s=>s.name).sort((a,b)=>(last.get(a)??0)-(last.get(b)??0));
   return NextResponse.json({ok:true,sources:names});
  }
  if(req.nextUrl.searchParams.get("list")==="instagram"){
   const names=(await activeSources()).filter(s=>s.platform==="instagram").map(s=>s.name);
   const last=new Map((await db.query("select name,last_success_at from sources where name=any($1)",[names]).catch(()=>({rows:[]}))).rows.map((r:any)=>[r.name,r.last_success_at?new Date(r.last_success_at).getTime():0]));
   return NextResponse.json({ok:true,sources:names.sort((a,b)=>(last.get(a)??0)-(last.get(b)??0))});
  }
  const names=(await activeSources()).filter(s=>s.platform!=="instagram").map(s=>s.name),origin=/localhost|127\.0\.0\.1/.test(req.nextUrl.host)?req.nextUrl.origin:SITE,results:any[]=new Array(names.length);
  await ensureSchema();
  const t0=Date.now(),left=()=>290e3-(Date.now()-t0);   // the whole run must end inside Vercel's 300 s limit
  const midday=isMiddayIngest(req.nextUrl.searchParams,req.headers);
  const trigger=midday?"midday":req.headers.get("user-agent")?.includes("vercel-cron")?"schedule":"manual";
  const log=await db.query("insert into ingest_log(trigger,sources) values($1,$2) returning id",[trigger,names.length]).catch(()=>null);
  // Keep the database small (it's billed by size and memory): the log of filtered-out events only needs a week,
  // and run history a month.
  // (Two days of the filtered-out log is plenty for the status page; it was 200 MB at a week with ~1,500 sources.)
  // (Trimming the filtered-out log and old events runs from the GitHub job via /api/admin/cleanup: here it ate the
  // morning update's time limit, and only 27 of 448 sources got read.)
  await db.query("delete from ingestion_runs where started_at<now()-interval '30 days'").catch(()=>{});
  // Morning-only housekeeping: the midday run only re-reads website sources, so it skips the
  // picture purge, photo library, repeating events, series, map backfill — and decidePending, the
  // route's one AI call — leaving the whole 300 s window (and no AI budget) to the sources.
  if(!midday){
  if(left()>210e3)await Promise.race([purgeImages().catch(()=>{}),new Promise(r=>setTimeout(r,25e3))]);   // saved pictures of events that are over
  if(left()>210e3)await Promise.race([buildLibrary(10).catch(()=>{}),new Promise(r=>setTimeout(r,120e3))]);   // stock photo library: fill any event type still missing photos — the awaited window has to cover the wanted-first topics (civic), not just the first few
  if(left()>210e3)await Promise.race([backfillEventPhotos(SITE).catch(()=>{}),new Promise(r=>setTimeout(r,25e3))]);   // one-time photo backfill for two past events whose flyers were never stored (then a no-op)
  if(left()>210e3)await Promise.race([backfillMissingPhotos().catch(()=>{}),new Promise(r=>setTimeout(r,25e3))]);   // general photo backfill: photo-less upcoming events get their organizer's photo (then a no-op per URL)
  if(left()>210e3)await Promise.race([backfillWeekendBroward().catch(()=>{}),new Promise(r=>setTimeout(r,25e3))]);   // Weekend Broward rows the reader will never re-read: the same feed enrichment, re-run over the stored rows (then a no-op once fixed)
  if(left()>210e3)await Promise.race([rereadSweep({limit:25,budgetMs:55e3}).catch(()=>{}),new Promise(r=>setTimeout(r,60e3))]);   // self-heal sweep: re-reads stored rows missing admission / good-to-know / end time, oldest first, capped per run and per day — the admin one-row-at-a-time re-read, automated
  if(left()>210e3)await Promise.race([refreshRepeating(SITE).catch(()=>{}),new Promise(r=>setTimeout(r,25e3))]);   // repeating community events: list the next dates
  if(left()>210e3)await Promise.race([decidePending(6).catch(()=>{}),new Promise(r=>setTimeout(r,60e3))]);   // photo types for new event titles (AI, free tier) — 6 calls need ~40-60 s (4.5 s pacing + latency), so the old 25 s cap only awaited ~3
  if(left()>210e3)await Promise.race([assignSeries().catch(()=>{}),new Promise(r=>setTimeout(r,25e3))]);   // annual-event families for listings added since the last run
  // Upcoming events saved without a map position get their town's center, so searches can find them.
  if(left()>200e3)try{const {rows}=await db.query("select distinct city from events where latitude is null and status='active' and local_date>=current_date and city is not null limit 40");
   for(const {city} of rows){const p=await cityCoords(city);if(p)await db.query("update events set latitude=$1,longitude=$2 where latitude is null and city=$3",[p.latitude,p.longitude,city])}}catch{}
  // Map-point repair, self-driving: towns get their real centers and venues their own points,
  // drained in this run's leftover window until the backlog is gone — the loop the admin regeo
  // route used to need a human to keep calling.
  if(left()>200e3)await Promise.race([drainRegeo("towns",45e3).catch(()=>{}),new Promise(r=>setTimeout(r,50e3))]);
  if(left()>200e3)await Promise.race([drainRegeo("venues",45e3).catch(()=>{}),new Promise(r=>setTimeout(r,50e3))]);
  }
  // Many regions now: stalest sources first, 10 at a time, and no new start after 4 minutes, so the run always
  // finishes inside its time limit and whatever didn't fit goes first next time.
  try{const last=new Map((await db.query("select name,last_success_at from sources").catch(()=>({rows:[]}))).rows.map((r:any)=>[r.name,r.last_success_at?new Date(r.last_success_at).getTime():0]));
   names.sort((a,b)=>(last.get(a)??0)-(last.get(b)??0))}catch{}
  let next=0;
  const worker=async()=>{while(next<names.length&&left()>45e3){const i=next++,name=names[i];
   try{
    const r=await fetch(`${origin}/api/ingest?source=${encodeURIComponent(name)}`,{method:"POST",headers:{authorization:auth},signal:AbortSignal.timeout(Math.max(5e3,Math.min(120e3,left()-8e3)))});
    const d=await r.json().catch(()=>({}));
    results[i]=d?.sources?.[0]||{source:name,found:0,accepted:0,rejected:0,status:"error",error:d?.error||`HTTP ${r.status}`};
   }catch(e:any){
    // Cut off by this run's own clock (it started late in the window): not a failure — it goes first next run.
    if(e?.name==="TimeoutError"&&left()<20e3){results[i]={source:name,found:0,accepted:0,rejected:0,status:"deferred"};continue}
    results[i]={source:name,found:0,accepted:0,rejected:0,status:"error",error:e?.name==="TimeoutError"?"Timed out":String(e?.message||e)}}
  }};
  await Promise.all(Array.from({length:Math.min(10,names.length)},worker));
  for(let i=0;i<names.length;i++)if(!results[i])results[i]={source:names[i],found:0,accepted:0,rejected:0,status:"deferred"};
  // Morning only: a second decidePending pass, after the sources ran — the
  // titles ingested this morning were not in the database when housekeeping
  // ran, so without this they wait until tomorrow's run to be AI-read.
  // (The midday run skips housekeeping and this too: it re-reads sources only.)
  if(!midday&&left()>70e3)await Promise.race([decidePending(6).catch(()=>{}),new Promise(r=>setTimeout(r,60e3))]);
  // Morning only: ONE bounded photo-topic re-decide (stale decisions, then borrowed-photo
  // disagreements; at most one AI call, and a title whose re-read returns the same topic is
  // marked settled so it can't loop) — the admin phototopics re-decide buttons, on a schedule.
  if(!midday&&left()>70e3)await Promise.race([redecideAutoBounded().catch(()=>{}),new Promise(r=>setTimeout(r,60e3))]);
  const ok=results.filter(r=>r?.status==="success").length,deferred=results.filter(r=>r?.status==="deferred").length;
  if(log?.rows?.[0])await db.query("update ingest_log set finished_at=now(),succeeded=$2,failed=$3 where id=$1",[log.rows[0].id,ok,results.length-ok-deferred]).catch(()=>{});
  return NextResponse.json({ok:true,startDate:ymd(now),endDate:ymd(end),sources:results});
 }catch(e:any){console.error("Ingestion failed",e);return NextResponse.json({ok:false,error:e?.message||"Ingestion failed"},{status:500})}
}
export const GET=run;
export const POST=run;
