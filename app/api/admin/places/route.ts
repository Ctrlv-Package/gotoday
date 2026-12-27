import {NextRequest,NextResponse} from "next/server";
import {requireAdmin} from "../../../../lib/adminAuth";
import {db} from "../../../../lib/db";
import {ensureSchema} from "../../../../lib/schema";
import {storeAdminPhotoFromUrl} from "../../../../lib/images";
import * as imagesLib from "../../../../lib/images";
import {isAttractionSlug,normVenueName,dateToYmd,PLACE_CATEGORIES} from "../../../../lib/attractionsPure";
export const dynamic="force-dynamic";

// GET  /api/admin/places -> every place, drafts included, with its photo status.
// POST /api/admin/places {slug, ...} -> add or update a place. With "test": true
//   it fetches the photo URL and reports the result without saving the place
//   (the sources pattern). With "reverify": true it re-fetches the stored
//   photo_url for an existing place and updates its photo status. With
//   "clearFlag": true it dismisses the place's verify flag by hand (only the
//   flag — no other field changes). A place only
//   saves as "published" when a real photo is stored; otherwise it saves as a
//   draft. A failed re-fetch never drops a stored copy: the photo stays, and
//   photo_status records the failure for checking.
const num=(v:any)=>{const n=Number(v);return Number.isFinite(n)?n:null};

export async function GET(req:NextRequest){
 const denied=requireAdmin(req);if(denied)return denied;
 await ensureSchema();
 const {rows}=await db.query(`select id,slug,name,town,category,address,latitude,longitude,website,summary_line,hours_url,setting,paid,description,good_to_know,photo_url,image_url,photo_credit,photo_source,status,until_date,photo_status,venue_match,last_checked,verify_note
  from attractions order by name`).catch(()=>({rows:[]}));
 return NextResponse.json({ok:true,places:rows.map((r:any)=>({id:Number(r.id),slug:r.slug,name:r.name,town:r.town,category:r.category,
  address:r.address,latitude:r.latitude==null?null:Number(r.latitude),longitude:r.longitude==null?null:Number(r.longitude),
  website:r.website,summaryLine:r.summary_line,hoursUrl:r.hours_url,setting:r.setting,paid:!!r.paid,
  description:r.description||"",goodToKnow:r.good_to_know,photoUrl:r.photo_url,imageUrl:r.image_url,
  photoCredit:r.photo_credit,photoSource:r.photo_source,status:r.status||"published",
  untilDate:dateToYmd(r.until_date),photoStatus:r.photo_status,venueMatch:r.venue_match,lastChecked:dateToYmd(r.last_checked),verifyNote:r.verify_note}))});
}

export async function POST(req:NextRequest){
 const denied=requireAdmin(req);if(denied)return denied;
 let b:any;try{b=await req.json()}catch{return NextResponse.json({ok:false,error:"Invalid JSON"},{status:400})}
 const slug=String(b?.slug||"").trim();
 if(!isAttractionSlug(slug))return NextResponse.json({ok:false,error:"slug must be lowercase letters, digits and single dashes (e.g. tinez-farms)"},{status:400});
 await ensureSchema();
 // Re-verify: re-fetch the stored photo_url for an existing place, and bump the
 // check date. A failure flags the place; it never drops the stored copy.
 if(b?.reverify){
  const {rows}=await db.query("select id,photo_url from attractions where slug=$1",[slug]).catch(()=>({rows:[]}));
  const row=rows[0];
  if(!row)return NextResponse.json({ok:false,error:"no such place"},{status:404});
  if(!row.photo_url)return NextResponse.json({ok:false,error:"no photo URL on file to re-verify"},{status:400});
  const stored=await storeAdminPhotoFromUrl(row.photo_url);
  if(!stored){
   await db.query("update attractions set photo_status=$1,updated_at=now() where id=$2",[`failed: ${imagesLib.lastAdminPhotoError||"could not store that photo"}`,row.id]).catch(()=>{});
   return NextResponse.json({ok:false,error:imagesLib.lastAdminPhotoError||"could not store that photo"},{status:422});
  }
  await db.query("update attractions set image_url=$1,photo_status='stored',last_checked=current_date,updated_at=now() where id=$2",[stored,row.id]);
  return NextResponse.json({ok:true,reverified:slug,stored});
 }
 // Clear flag: an admin dismissing a place's verify flag by hand — the
 // warning was checked and is resolved (or was a false alarm). It clears
 // ONLY the flag: the summary is not written (so the save's summary-
 // comparison clearing below is not involved), no other field changes,
 // and last_checked does not move — the next unflagged re-check run
 // advances it naturally.
 if(b?.clearFlag){
  const {rows}=await db.query("select id from attractions where slug=$1",[slug]).catch(()=>({rows:[]}));
  if(!rows[0])return NextResponse.json({ok:false,error:"no such place"},{status:404});
  await db.query("update attractions set verify_note=null,updated_at=now() where slug=$1",[slug]);
  return NextResponse.json({ok:true,cleared:slug});
 }
 const name=String(b?.name||"").trim(),town=String(b?.town||"").trim();
 if(!name||!town)return NextResponse.json({ok:false,error:"name and town are required"},{status:400});
 const category=String(b?.category||"").toLowerCase();
 if(!PLACE_CATEGORIES.some(c=>c.key===category))return NextResponse.json({ok:false,error:`unknown category. Use one of: ${PLACE_CATEGORIES.map(c=>c.key).join(", ")}`},{status:400});
 const status=String(b?.status||"published")==="draft"?"draft":"published";
 const untilDate=/^\d{4}-\d{2}-\d{2}$/.test(String(b?.untilDate||""))?String(b.untilDate):null;
 const lastChecked=/^\d{4}-\d{2}-\d{2}$/.test(String(b?.lastChecked||""))?String(b.lastChecked):null;
 const photoUrl=String(b?.photoUrl||"").trim()||null;
 const photoSource=["own-site","commons","guide","video"].includes(b?.photoSource)?b.photoSource:null;
 // Test: fetch the photo and report the result without saving the place. (The
 // fetch stores the image bytes under their deterministic key, so a save right
 // after is a no-op for the bytes.)
 if(b?.test){
  if(!photoUrl)return NextResponse.json({ok:false,error:"paste a photo URL to test"},{status:400});
  const stored=await storeAdminPhotoFromUrl(photoUrl);
  if(!stored)return NextResponse.json({ok:false,error:imagesLib.lastAdminPhotoError||"could not store that photo"},{status:422});
  return NextResponse.json({ok:true,tested:true,stored});
 }
 // Save: store the photo first. A fetch failure keeps an existing stored copy
 // (the origin going away does not invalidate bytes we already hold) and flags
 // the failure; only a place with no stored copy at all loses its image.
 const prev=await db.query("select image_url from attractions where slug=$1",[slug]).catch(()=>({rows:[]}));
 let imageUrl:string|null=prev.rows[0]?.image_url||null,photoStatus:string|null=null;
 if(photoUrl){
  const stored=await storeAdminPhotoFromUrl(photoUrl);
  if(stored){imageUrl=stored;photoStatus="stored";}
  else{photoStatus=`failed: ${imagesLib.lastAdminPhotoError||"could not store that photo"}`;if(!prev.rows[0]?.image_url)imageUrl=null;}
 }else{imageUrl=null;photoStatus=null;}
 // The photo gate, at write time: a place only publishes with a stored photo.
 const finalStatus=status==="published"&&!imageUrl?"draft":status;
 const note=status==="published"&&!imageUrl?"saved as a draft — no verified photo is stored yet":null;
 const vals=[slug,name,town,category,String(b?.address||"").trim()||null,num(b?.latitude),num(b?.longitude),
  String(b?.website||"").trim()||null,String(b?.summaryLine||"").trim()||null,String(b?.hoursUrl||"").trim()||null,
  ["indoor","outdoor","both"].includes(b?.setting)?b.setting:null,!!b?.paid,
  String(b?.description||"").trim(),String(b?.goodToKnow||"").trim()||null,
  photoUrl,imageUrl,String(b?.photoCredit||"").trim()||null,photoSource,finalStatus,untilDate,photoStatus,
  String(b?.venueMatch||"").trim()||normVenueName(name),lastChecked];
 // The save clears the place's verify flag ONLY when it writes an updated
 // summary (the SQL below compares the incoming summary against the stored
 // one): the flag means "the stored summary may be stale", and a new
 // summary is its resolution. Saving with the summary unchanged leaves
 // the flag alone.
 const saved=await db.query(`insert into attractions(slug,name,town,category,address,latitude,longitude,website,summary_line,hours_url,setting,paid,description,good_to_know,photo_url,image_url,photo_credit,photo_source,status,until_date,photo_status,venue_match,last_checked)
  values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
  on conflict(slug) do update set name=excluded.name,town=excluded.town,category=excluded.category,address=excluded.address,
  latitude=excluded.latitude,longitude=excluded.longitude,website=excluded.website,summary_line=excluded.summary_line,
  verify_note=case when excluded.summary_line is distinct from attractions.summary_line then null else attractions.verify_note end,
  hours_url=excluded.hours_url,setting=excluded.setting,paid=excluded.paid,description=excluded.description,
  good_to_know=excluded.good_to_know,photo_url=excluded.photo_url,image_url=excluded.image_url,
  photo_credit=excluded.photo_credit,photo_source=excluded.photo_source,status=excluded.status,
  until_date=excluded.until_date,photo_status=excluded.photo_status,venue_match=excluded.venue_match,
  last_checked=coalesce(excluded.last_checked,attractions.last_checked),updated_at=now()
  returning slug,status,photo_status`,vals).catch(()=>({rows:[]}));
 const row=saved.rows[0];
 if(!row)return NextResponse.json({ok:false,error:"could not save that place"},{status:500});
 return NextResponse.json({ok:true,saved:row.slug,status:row.status,photoStatus:row.photo_status,note});
}
