import {trackAction} from "../../../../lib/track";
import {NextRequest} from "next/server";
import {loadEvent,toCalEventOn} from "../../../../lib/event-detail";
import {icsResponse} from "../../../../lib/calendar";
import {publicOrigin} from "../../../../lib/site";
export const dynamic="force-dynamic";
export async function GET(req:NextRequest,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;const e=await loadEvent(id);
 if(!e)return new Response("Not found",{status:404});
 trackAction(id,"calendar").catch(()=>{});
 return icsResponse(toCalEventOn(e,new URL(`/events/${encodeURIComponent(id)}`,publicOrigin(req.nextUrl.origin)).toString(),req.nextUrl.searchParams.get("d")));
}
