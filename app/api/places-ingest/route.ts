// Scheduled places ingestion (Dec 27, 2026): the pipeline's clock.
// GET/POST /api/places-ingest -> run the whole pipeline (mine, verify,
//   re-verify) for the South Florida pilot.
//
// Why a schedule is not optional: rejected_events rows are pruned 2 days
// after their ingestion run (see /api/admin/cleanup), and the mine step
// reads exactly that window — a lead that drops out of the window before a
// run is lost for good. A lead once mined is kept in place_candidates, so
// the daily run loses nothing.
//
// THE SCHEDULE IS THE HETZNER BOX'S CRONTAB — not Vercel. Since the
// Dec 27, 2026 cutover the live site and its database run on the Hetzner
// box; a Vercel cron would call the Vercel deployment, whose environment
// points at the old (Neon) database copy, so the daily run would mine and
// write the WRONG database and live candidates would still be lost. There
// is deliberately no places-ingest entry in vercel.json. The box crontab
// (added on the box at deploy time) calls this route on the live site
// daily at 19:30 UTC — after the day's 18:00 event ingest, so the day's
// rejected daily-attraction listings exist to be mined:
//
//   # crontab -e, as the user that owns /opt/gotoday on the box:
//   INGESTION_SECRET=<the box's INGESTION_SECRET>
//   30 19 * * * curl -fsS -H "Authorization: Bearer $INGESTION_SECRET" https://mygotoday.com/api/places-ingest >> /opt/gotoday/places-ingest.log 2>&1
//
// Auth: the admin secret or the cron secret (requireAdminOrCron — the
// same check /api/ingest uses). Runs are mutually exclusive inside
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
