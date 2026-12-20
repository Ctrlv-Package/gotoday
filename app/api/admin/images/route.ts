import {NextRequest,NextResponse} from "next/server";
import {requireAdmin} from "../../../../lib/adminAuth";
import {db} from "../../../../lib/db";
import * as imagesLib from "../../../../lib/images";
export const dynamic="force-dynamic";
// GET /api/admin/images (Bearer INGESTION_SECRET): how many event pictures we keep, their size, and the database size
// (Neon's free plan allows 0.5 GB), plus how many upcoming events still point at an Instagram link.
export async function GET(req:NextRequest){
 const denied=requireAdmin(req);if(denied)return denied;
 const r=(await db.query(`select (select count(*)::int from images) as images,(select coalesce(sum(bytes),0)::bigint from images) as image_bytes,pg_database_size(current_database())::bigint as db_bytes,
  (select count(*)::int from events where local_date>=current_date and status='active' and image_url like '/img/%') as upcoming_own,
  (select count(*)::int from events where local_date>=current_date and status='active' and image_url ~ 'cdninstagram|fbcdn') as upcoming_instagram_links`).catch((e:any)=>({rows:[{error:String(e?.message||e)}]}))).rows[0];
 return NextResponse.json({ok:true,...r});
}

const parseId=(v:unknown)=>{const n=Number(String(v??"").replace(/^db-/,""));return Number.isInteger(n)&&n>0?n:0};
// Point one event row at an already-stored /img/ key. Only that row changes.
async function applyPhoto(id:number,key:string){
 const r=await db.query("update events set image_url=$1,updated_at=now() where id=$2 returning id,title",[key,id]);
 const updated=r.rows[0];
 if(!updated)return NextResponse.json({ok:false,error:"No event with that id"},{status:400});
 return NextResponse.json({ok:true,id:updated.id,title:updated.title,image:key});
}
// Set one event's photo from bytes: store the picture whole (never cropped) and point
// only that one event row at it. Returns {ok,id,title,image:"/img/<key>"}.
async function setPhoto(id:number,buf:Buffer,origin:string){
 const ev=await db.query("select id,title from events where id=$1",[id]);
 if(!ev.rows[0])return NextResponse.json({ok:false,error:"No event with that id"},{status:400});
 const key=await imagesLib.saveAdminPhoto(buf,origin);
 if(!key)return NextResponse.json({ok:false,error:imagesLib.lastAdminPhotoError||"Could not store that photo"},{status:400});
 return applyPhoto(id,key);
}

// POST /api/admin/images (Bearer INGESTION_SECRET):
//  {id:"db-305561"} — take a wrong picture off one event right away (the card falls
//  back to a matching library photo). The next reading of its source picks the picture
//  again with the current rules.
//  {id:"db-305561",imageUrl:"https://…"} — set that event's photo from a public image URL.
//  multipart form with id + file — set that event's photo from an uploaded file.
// Setting stores the photo whole and touches only the named event row.
export async function POST(req:NextRequest){
 const denied=requireAdmin(req);if(denied)return denied;
 const ct=req.headers.get("content-type")||"";
 if(ct.includes("multipart/form-data")){
  let form:FormData;try{form=await req.formData()}catch{return NextResponse.json({ok:false,error:"Could not read the upload"},{status:400})}
  const id=parseId(form.get("id"));
  if(!id)return NextResponse.json({ok:false,error:"Event id required"},{status:400});
  const file=form.get("file");
  if(!(file instanceof File)||file.size===0)return NextResponse.json({ok:false,error:"A photo file is required"},{status:400});
  if(file.size>10_000_000)return NextResponse.json({ok:false,error:"That photo is too large (10 MB max)"},{status:413});
  const buf=Buffer.from(await file.arrayBuffer());
  return setPhoto(id,buf,`upload:${file.name}`);
 }
 const b:any=await req.json().catch(()=>({}));const id=parseId(b?.id);
 const img=typeof b?.image==="string"&&b.image.startsWith("/img/")?b.image:"";
 if(img){const r=await db.query("update events set image_url=null,updated_at=now() where image_url=$1 returning id,title",[img]);return NextResponse.json({ok:true,cleared:r.rows})}
 if(typeof b?.imageUrl==="string"&&b.imageUrl.trim()){
  if(!id)return NextResponse.json({ok:false,error:"Event id required"},{status:400});
  const ev=await db.query("select id,title from events where id=$1",[id]);
  if(!ev.rows[0])return NextResponse.json({ok:false,error:"No event with that id"},{status:400});
  const key=await imagesLib.storeAdminPhotoFromUrl(b.imageUrl.trim());
  if(!key)return NextResponse.json({ok:false,error:imagesLib.lastAdminPhotoError||"Could not store that image"},{status:400});
  return applyPhoto(id,key);
 }
 if(!id)return NextResponse.json({ok:false,error:"id or image required"},{status:400});
 // The same picture is often on other copies of the event (another day, an earlier reading); cards borrow pictures from
 // copies, so the picture comes off every event that carries it.
 const r=await db.query("update events set image_url=null,updated_at=now() where image_url=(select image_url from events where id=$1 and image_url is not null) or id=$1 returning id,title",[id]);
 return NextResponse.json({ok:true,cleared:r.rows});
}
