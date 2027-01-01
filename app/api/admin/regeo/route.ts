import {NextRequest,NextResponse} from "next/server";
import {requireAdmin} from "../../../../lib/adminAuth";
import {drainRegeo} from "../../../../lib/regeo";
export const dynamic="force-dynamic";
export const maxDuration=300;
// POST /api/admin/regeo?step=towns|venues|igtowns (Bearer <redacted>): repair map points saved before towns had real
// centers and named places were looked up. towns: each town's center from OpenStreetMap; events still sitting on the old
// (ZIP-average) center move to the real one. venues: upcoming events at a named place that still sit on their town's
// center get the place's own point. igtowns: Instagram events saved with a clipped town get the town their post named.
// The logic lives in lib/regeo.ts (drainRegeo): one call now loops the batches itself until "left" is 0 or the
// route's time budget runs out — and the scheduled ingestion run drains the same steps, so the backlog clears
// with nobody calling this by hand at all.
export async function POST(req:NextRequest){
 const denied=requireAdmin(req);if(denied)return denied;
 const step=req.nextUrl.searchParams.get("step");
 if(step==="igtowns"){
  const r=await drainRegeo("igtowns",240e3,{after:Number(req.nextUrl.searchParams.get("after"))||0});
  return NextResponse.json({ok:true,checked:r.checked,fixed:r.fixed,last:r.last,examples:r.examples.slice(0,25)});
 }
 if(step==="towns"){
  const r=await drainRegeo("towns",240e3,{redo:!!req.nextUrl.searchParams.get("redo")});
  return NextResponse.json({ok:true,step,moved:r.moved,left:r.left,changed:r.changed.slice(0,60)});
 }
 if(step==="venues"){
  const r=await drainRegeo("venues",240e3);
  return NextResponse.json({ok:true,step,tried:r.tried,moved:r.moved,left:r.left,found:r.found.slice(0,80)});
 }
 return NextResponse.json({ok:false,error:"step=towns or step=venues"});
}
