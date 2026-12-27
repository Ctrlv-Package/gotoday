// Scheduled places ingestion (Dec 27, 2026): the pipeline's clock.
// GET/POST /api/places-ingest -> run the whole pipeline (mine, verify,
//   re-verify) for the South Florida pilot.
//
// Why a schedule is not optional: rejected_events rows are pruned 2 days
// after their ingestion run (see /api/admin/cleanup), and the mine step
// reads exactly that window — a lead that drops out of the window before a
// run is lost for good. vercel.json calls this route daily (19:30 UTC,
// after the day's 18:00 event ingest, so the day's rejected daily-attraction
// listings exist to be mined); on the Hetzner box the same route answers a
// crontab curl with the admin secret. A lead once mined is kept in
// place_candidates, so the daily run loses nothing.
//
// Auth: the admin secret or the Vercel Cron secret (requireAdminOrCron —
// the same check /api/ingest uses). Runs are mutually exclusive inside
// runPlacesIngest: a second starter gets a 409, not a second writer.
import {NextRequest,NextResponse} from "next/server";
import {requireAdminOrCron} from "../../../lib/adminAuth";
import {PILOT_AREA,runPlacesIngest} from "../../../lib/placesIngest";
export const dynamic="force-dynamic";
export const maxDuration=300;

async function run(req:NextRequest){
 const denied=requireAdminOrCron(req);if(denied)return denied;
 const result=await runPlacesIngest("all",PILOT_AREA,{trigger:"cron"});
 if(!result.ok)return NextResponse.json({ok:false,error:result.error},{status:409});
 return NextResponse.json(result);
}
export const GET=run;
export const POST=run;
