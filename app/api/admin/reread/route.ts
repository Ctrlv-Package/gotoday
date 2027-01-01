// POST /api/admin/reread {id:"db-123"} (Bearer <redacted>): self-heal for an
// already-ingested row — fill its missing admission price, "Good to know" note, or end
// time, or delete it when the discovery rule rejects it. The logic lives in lib/reread.ts
// (rereadEvent), shared with the automatic sweep the scheduled ingestion run drains the
// backlog with, so a row heals the same way whether a person or the sweep re-reads it.
import {NextRequest,NextResponse} from "next/server";
import {requireAdmin} from "../../../../lib/adminAuth";
import {rereadEvent} from "../../../../lib/reread";
export const dynamic="force-dynamic";
export async function POST(req:NextRequest){
 const denied=requireAdmin(req);if(denied)return denied;
 const b:any=await req.json().catch(()=>({}));const id=Number(String(b?.id||"").replace(/^db-/,""));
 if(!id)return NextResponse.json({ok:false,error:"id required"},{status:400});
 const r=await rereadEvent(id);
 if(!r.ok)return NextResponse.json({ok:false,error:r.error},{status:r.status});
 return NextResponse.json(r);
}
