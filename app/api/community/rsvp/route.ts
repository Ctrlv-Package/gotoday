import {NextRequest,NextResponse} from "next/server";
import {addRsvp} from "../../../../lib/community";
import {checkRateLimit,rateLimitedResponse} from "../../../../lib/rateLimit";
export const dynamic="force-dynamic";
export async function POST(req:NextRequest){
 const b=await req.json().catch(()=>null);
 if(!b?.share)return NextResponse.json({ok:false,error:"Missing event."},{status:400});
 const limited=await checkRateLimit(req,"rsvp");
 if(!limited.allowed)return rateLimitedResponse(limited.retryAfterSeconds);
 const r=await addRsvp(String(b.share),b);
 if("error" in r)return NextResponse.json({ok:false,error:r.error},{status:422});
 return NextResponse.json({ok:true});
}
