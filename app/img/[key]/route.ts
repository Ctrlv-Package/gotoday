import {NextRequest,NextResponse} from "next/server";
import {getImage,getImageVariant} from "../../../lib/images";
import {parseImageWidth} from "../../../lib/imageUrls";
export const dynamic="force-dynamic";

// Our saved copy of an event picture. A key always means the same picture, so browsers and Vercel's CDN keep it.
// ?w=400 (or 800/1200) serves a smaller copy for cards and phones; any other value — or a resize that
// fails — serves the stored picture, so old /img/<key> links keep working exactly as before.
export async function GET(req:NextRequest,{params}:{params:Promise<{key:string}>}){
 const {key}=await params;
 if(!/^[0-9a-f]{24}$/.test(key))return new NextResponse("Not found",{status:404});
 const w=parseImageWidth(req.nextUrl.searchParams.get("w"));
 let img=w?await getImageVariant(key,w).catch(()=>undefined):undefined;
 if(!img)img=await getImage(key).catch(()=>undefined);
 if(!img)return new NextResponse("Not found",{status:404,headers:{"cache-control":"public, max-age=300"}});
 return new NextResponse(new Uint8Array(img.data),{headers:{"content-type":img.type,"cache-control":"public, max-age=31536000, s-maxage=31536000, immutable"}});
}
