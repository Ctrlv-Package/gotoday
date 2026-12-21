import {db} from "./db";
import {imageKey,isOwnImage,storePhotoFromUrl,lastPhotoStoreError,existingImageKeys} from "./images";
import {dedupeKey} from "./ingestion/utils";
import {fetchPageHtml,pageFacts} from "./sources/freeDetails";
import type {EventRecord} from "./ingestion/types";

// Automatic photo repair — no admin page, no secret, no manual step.
//
// Why these two events have no real photo (traced in code, Dec 20, 2026):
// - Day of the Dead (db-2937838): the Riverwalk fetcher never copies pictures
//   (keepImages runs only for Instagram sources), and /me never shows an external
//   URL (app/me/page.tsx only uses stored /img/ copies), so the listing fell back
//   to a library substitute even though the flyer is public.
// - Weston Dog Fest (db-350077): @westonexecutiveoffices, the account that posted
//   the flyer, is not a configured source — no ingest run ever saw that post.
// Two loss mechanisms in the ingest itself were also found and are fixed here:
// an Instagram re-read with no picture used to null the stored /img/ copy
// (see IMAGE_UPSERT), and a website source's external photo could overwrite one.
//
// Photos are stored through the NORMAL path (storePhotoFromUrl): small WebP copies
// filed under their origin URL, so the normal 90-day purge rule applies — there is
// no "admin:" marker and no exemption. Consequence, stated plainly: these two
// copies will be purged around Feb 5–6, 2027, once no event in the last 90 days
// still shows them, and the cards fall back to library photos until the next
// occurrences are announced (Nov 2027) and self-healed below. Two small copies
// (~60 KB each) is the whole cost; the backfill is one-time and then a no-op.

/** The Day of the Dead 2026 flyer, still public on the organizer's own site. */
export const DOTD_FLYER_URL="https://www.goriverwalk.com/wp-content/uploads/2026/10/DOTD26-Flyer-R2-663x1024.jpg";
/** The Dog Fest flyer has no stable public URL (its Instagram link is signed and
 *  expires), so the verified file ships with the site as a seed asset and is
 *  fetched from the site's own public address. */
export const DOGFEST_SEED_PATH="/seed-photos/dogfest-flyer.jpg";

/** The two events to repair, with where their real photo comes from. */
export function backfillTargets(site:string){
 const base=String(site||"").replace(/\/$/,"");
 return [
  {eventId:2937838,imageUrl:DOTD_FLYER_URL},
  {eventId:350077,imageUrl:`${base}${DOGFEST_SEED_PATH}`},
 ];
}

export async function ensurePhotoBackfills(){
 await db.query(`create table if not exists photo_backfills(event_id bigint primary key,image_url text not null,fixed_at timestamptz default now())`);
}

/** Store the two known flyers, once. Idempotent: an event that already has a real
 *  stored photo is recorded as done and left alone; a failed fetch is retried on
 *  the next run (nothing is recorded), and a fixed event is never touched again —
 *  so after both are set this is two cheap SELECTs per run and then silence. */
export async function backfillEventPhotos(site:string):Promise<{fixed:number;skipped:number;failed:number}>{
 const targets=backfillTargets(site),out={fixed:0,skipped:0,failed:0};
 try{await ensurePhotoBackfills()}catch(e:any){console.log(`photo backfill: ${e?.message||e}`);return{fixed:0,skipped:0,failed:targets.length}}
 for(const t of targets){
  try{
   const done=(await db.query("select event_id from photo_backfills where event_id=$1",[t.eventId]).catch(()=>({rows:[]}))).rows[0];
   if(done){out.skipped++;continue}
   const row=(await db.query("select id,image_url from events where id=$1",[t.eventId]).catch(()=>({rows:[]}))).rows[0];
   if(!row){console.log(`photo backfill: no event db-${t.eventId}`);out.failed++;continue}
   if(row.image_url&&isOwnImage(row.image_url)){
    const bytes=(await db.query("select 1 from images where key=$1",[String(row.image_url).slice(5)]).catch(()=>({rowCount:0}))).rowCount;
    if(bytes){await db.query("insert into photo_backfills(event_id,image_url) values($1,$2) on conflict(event_id) do nothing",[t.eventId,t.imageUrl]);out.skipped++;continue}
   }
   const stored=await storePhotoFromUrl(t.imageUrl);
   if(!stored){console.log(`photo backfill db-${t.eventId}: ${lastPhotoStoreError}`);out.failed++;continue}
   await db.query("update events set image_url=$1,updated_at=now() where id=$2",[stored,t.eventId]);
   await db.query("insert into photo_backfills(event_id,image_url) values($1,$2) on conflict(event_id) do nothing",[t.eventId,t.imageUrl]);
   out.fixed++;
  }catch(e:any){console.log(`photo backfill db-${t.eventId}: ${e?.message||e}`);out.failed++}
 }
 return out;
}

/** Added photo-copy work per source per run. Bounds the fetch + resize work the
 *  self-heal adds: the photo-less backlog drains over runs, and most events
 *  already have a stored photo, so the cap is rarely reached. */
export const MAX_PHOTO_HEALS_PER_SOURCE=10;

/** General photo backfill over the photo-less backlog — the PR #89 backfill, but
 *  for every event, not named ones. Two kinds of upcoming active events:
 *  - an external image_url with no stored /img/ copy: store the copy;
 *  - no image at all: try the event's official_url og:image (same rejection checks).
 *  Bounded per run (attempt cap + time budget) and recorded in photo_backfills by
 *  (event_id, source URL) once fixed, so a fixed event is never touched again and
 *  a changed photo is attempted once. A failed fetch is NOT recorded (retried on
 *  the next run, like the named backfill above) and never fails the run — a missed
 *  photo falls back to the library substitute, which is the status quo. Instagram
 *  links and Ticketmaster dam/c/ placeholders are skipped: keepImages already
 *  attempted the first at read time, and the second is dropped at read time. */
export const MAX_GENERAL_PHOTO_BACKFILLS_PER_RUN=20;
export const MAX_GENERAL_PHOTO_BACKFILL_MS=20000;
const SOCIAL_OFFICIAL=/instagram\.com|facebook\.com/i;
export async function backfillMissingPhotos():Promise<{fixed:number;skipped:number;failed:number}>{
 const out={fixed:0,skipped:0,failed:0};
 const t0=Date.now();
 try{await ensurePhotoBackfills()}catch(e:any){console.log(`photo backfill: ${e?.message||e}`);return out}
 let rows:any[]=[];
 try{
  rows=(await db.query(`select id,title,image_url,official_url from events where status='active' and local_date>=current_date and ((image_url is not null and image_url not like '/img/%' and image_url not like '%cdninstagram.com%' and image_url not like '%fbcdn.net%' and image_url not like '%ticketm.net/dam/c/%') or image_url is null) order by local_date asc,id asc limit 60`)).rows;
 }catch(e:any){console.log(`photo backfill: ${e?.message||e}`);return out}
 // Batch-check which external URLs already have a stored copy (the copy exists but
 // the pointer was never updated — that fix costs no fetch and no attempt).
 const ext=rows.filter(r=>r.image_url);
 const keys=new Map(ext.map(r=>[imageKey(r.image_url),r.image_url]));
 let have=new Set<string>();
 try{have=await existingImageKeys([...keys.keys()])}catch{}
 const record=async(id:number,url:string)=>{await db.query("insert into photo_backfills(event_id,image_url) values($1,$2) on conflict(event_id) do update set image_url=excluded.image_url,fixed_at=now()",[id,url]).catch(()=>{})};
 const done=async(id:number,url:string)=>{const r=(await db.query("select image_url from photo_backfills where event_id=$1",[id]).catch(()=>({rows:[]}))).rows[0];return r?.image_url===url};
 let attempts=0;
 for(const r of rows){
  if(attempts>=MAX_GENERAL_PHOTO_BACKFILLS_PER_RUN||Date.now()-t0>MAX_GENERAL_PHOTO_BACKFILL_MS)break;
  try{
   if(r.image_url){
    // Kind (a): external photo, no stored copy yet.
    if(have.has(imageKey(r.image_url))){
     await db.query("update events set image_url=$1,updated_at=now() where id=$2",[`/img/${imageKey(r.image_url)}`,r.id]).catch(()=>{});
     await record(r.id,r.image_url);out.fixed++;continue;
    }
    if(await done(r.id,r.image_url)){out.skipped++;continue}
    attempts++;
    const stored=await storePhotoFromUrl(r.image_url);
    if(!stored){console.log(`photo backfill db-${r.id}: ${lastPhotoStoreError}`);out.failed++;continue}
    await db.query("update events set image_url=$1,updated_at=now() where id=$2",[stored,r.id]).catch(()=>{});
    await record(r.id,r.image_url);out.fixed++;
   }else{
    // Kind (b): no photo at all — try the organizer's page.
    const u=String(r.official_url||"");
    if(!u||SOCIAL_OFFICIAL.test(u)){out.skipped++;continue}
    if(await done(r.id,u)){out.skipped++;continue}
    attempts++;
    const html=await fetchPageHtml(u);
    const img=html?pageFacts(html).image:undefined;
    if(!img){out.failed++;continue}
    if(await done(r.id,img)){out.skipped++;continue}
    const stored=await storePhotoFromUrl(img);
    if(!stored){console.log(`photo backfill db-${r.id}: ${lastPhotoStoreError}`);out.failed++;continue}
    await db.query("update events set image_url=$1,updated_at=now() where id=$2",[stored,r.id]).catch(()=>{});
    await record(r.id,img);out.fixed++;
   }
  }catch(e:any){console.log(`photo backfill db-${r.id}: ${e?.message||e}`);out.failed++}
 }
 return out;
}

/** Self-heal for one ingested record, before it is saved. A website source's photo
 *  is an external link, which /me never shows and which can break — when the event
 *  has no stored copy yet, fetch the small copy now. Instagram links are skipped:
 *  keepImages already attempted them at read time, and a signed link that failed
 *  there will not succeed on retry. Returns true when a copy was attempted (so the
 *  caller can count it against the per-run cap). The record's image is replaced
 *  only by a stored /img/ copy, or — when the copy fails — by the stored copy the
 *  event already had; it is never left pointing at a dead or downgrading link. */
export async function healRecordPhoto(e:EventRecord,findRow:(fingerprint:string)=>Promise<{image_url:string|null}|null>):Promise<boolean>{
 const url=e.image;
 if(!url||isOwnImage(url)||/cdninstagram\.com|fbcdn\.net/.test(url))return false;
 let row:{image_url:string|null}|null=null;
 try{row=await findRow(dedupeKey(e))}catch{return false}
 const existing=row?.image_url||null;
 if(existing&&isOwnImage(existing)&&existing===`/img/${imageKey(url)}`){e.image=existing;return false}
 const stored=await storePhotoFromUrl(url);
 if(stored){e.image=stored;return true}
 if(existing&&isOwnImage(existing))e.image=existing;
 return false;
}
