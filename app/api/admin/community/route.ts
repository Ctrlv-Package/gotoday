import {NextRequest,NextResponse} from "next/server";
import {requireAdmin} from "../../../../lib/adminAuth";
import {pendingEvents,reviewEvent} from "../../../../lib/community";
import {publicOrigin} from "../../../../lib/site";
export const dynamic="force-dynamic";
// Public events the automatic check wasn't sure about wait here for approval.
export async function GET(req:NextRequest){
 const denied=requireAdmin(req);if(denied)return denied;
 return NextResponse.json({ok:true,pending:(await pendingEvents()).map(({eventId,...e})=>({...e,shareUrl:`${publicOrigin(req.nextUrl.origin)}/e/${e.shareToken}`}))});
}
export async function POST(req:NextRequest){
 const denied=requireAdmin(req);if(denied)return denied;
 const b=await req.json().catch(()=>({}));
 const ok=await reviewEvent(Number(b.id),b.approve===true,publicOrigin(req.nextUrl.origin));
 return NextResponse.json({ok},{status:ok?200:404});
}
