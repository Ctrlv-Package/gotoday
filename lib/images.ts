import {createHash} from "crypto";
import {db} from "./db";
import {isGenericPicture} from "./pictures";

// Instagram's picture links are signed and stop working after a few days, and each update only re-reads an
// account's latest posts, so a flyer posted a while back would lose its picture before the event happens.
// Keep our own small copy (≤ 800px wide, WebP, ~60 KB) when the post is read; cards show /img/<key>, which never expires.
// Copies of pictures no upcoming event uses any more are deleted daily (purgeImages).
let ready:Promise<unknown>|null=null;
const schema=()=>ready??=db.query("create table if not exists images(key text primary key,type text not null,data bytea not null,bytes int not null,source_url text,created_at timestamptz default now())").catch(()=>{ready=null});

/** The same picture keeps the same key even as its signed link changes (the link's file name is stable). */
export function imageKey(url:string){
 const path=(()=>{try{return new URL(url).pathname}catch{return url.split("?")[0]}})();
 return createHash("sha1").update(path.split("/").pop()||path).digest("hex").slice(0,24);
}
export const isOwnImage=(u?:string|null)=>!!u&&u.startsWith("/img/");
const needsCopy=(u?:string|null)=>!!u&&/cdninstagram\.com|fbcdn\.net/.test(u);

export async function keepImage(url?:string):Promise<string|undefined>{
 if(!needsCopy(url))return url;
 await schema();
 const key=imageKey(url!),local=`/img/${key}`;
 if((await db.query("select 1 from images where key=$1",[key]).catch(()=>({rowCount:0}))).rowCount)return local;
 // Its link has already expired: nothing to copy.
 const oe=url!.match(/[?&]oe=([0-9A-Fa-f]{8})/);if(oe&&parseInt(oe[1],16)*1000<Date.now())return url;
 try{
  const r=await fetch(url!,{signal:AbortSignal.timeout(15000)});if(!r.ok)return url;
  const buf=Buffer.from(await r.arrayBuffer());if(buf.length<500)return url;
  const sharp=(await import("sharp")).default;
  const out=await sharp(buf,{failOn:"none"}).rotate().resize({width:800,height:1200,fit:"inside",withoutEnlargement:true}).webp({quality:66}).toBuffer();
  await db.query("insert into images(key,type,data,bytes,source_url) values($1,'image/webp',$2,$3,$4) on conflict(key) do nothing",[key,out,out.length,url!.split("?")[0].slice(0,500)]);
  return local;
 }catch(e:any){console.log(`image copy failed: ${e?.message||e}`);return url}
}

/** Copy several at once (a few at a time). */
export async function keepImages<T extends {image?:string}>(list:T[]):Promise<T[]>{
 let next=0;
 await Promise.all(Array.from({length:4},async()=>{while(next<list.length){const e=list[next++];e.image=await keepImage(e.image)}}));
 return list;
}

export let lastStoreError="";
/** Save picture bytes we already have (shrunk to 900×600 WebP) under a given name; returns /img/<key>. */
export async function saveImageData(buf:Buffer,name:string,source:string):Promise<string|undefined>{
 await schema();
 const key=createHash("sha1").update(name).digest("hex").slice(0,24),local=`/img/${key}`;
 try{
  const sharp=(await import("sharp")).default;
  const out=await sharp(buf,{failOn:"none"}).rotate().resize({width:900,height:600,fit:"cover",position:"attention"}).webp({quality:70}).toBuffer();
  await db.query("insert into images(key,type,data,bytes,source_url) values($1,'image/webp',$2,$3,$4) on conflict(key) do nothing",[key,out,out.length,source.slice(0,500)]);
  return local;
 }catch{return}
}
export let lastPhotoStoreError="";
/** The read-time shared-image rule, applied before a photo is stored: one URL on 3+
 *  differently-titled events is a cover or placeholder (a city's generic banner),
 *  not any one event's picture. Same query shape as the listing route — it checks
 *  both the raw URL and the /img/ form, since a stored copy keeps the event pointing
 *  at the raw URL until the pointer is updated. No index on image_url, so this is a
 *  scan of the events table; callers keep the attempts bounded (heal cap, backfill cap). */
export async function isSharedImageUrl(url:string):Promise<boolean>{
 const key=imageKey(url);
 const {rows}=await db.query("select image_url from events where image_url=$1 or image_url=$2 group by image_url having count(distinct lower(title))>=3",[url,`/img/${key}`]).catch(()=>({rows:[]}));
 return rows.length>0;
}
/** Store a photo from any public URL the normal way: our own small copy (≤800px, WebP,
 *  the same profile as keepImage's Instagram copies — about 60 KB), filed under the
 *  origin URL, so the normal 90-day purge rule applies. Unlike the admin path there is
 *  no "admin:" marker: once no event in the last 90 days still shows it, the copy is
 *  cleaned out like any other. Returns /img/<key>, or undefined with
 *  lastPhotoStoreError explaining why. The key is deterministic (from the URL's file
 *  name), so storing the same URL twice is a no-op. */
export async function storePhotoFromUrl(url:string):Promise<string|undefined>{
 await schema();
 lastPhotoStoreError="";
 let u:URL;try{u=new URL(url)}catch{lastPhotoStoreError="not a public http(s) URL";return}
 if(u.protocol!=="http:"&&u.protocol!=="https:"){lastPhotoStoreError="not a public http(s) URL";return}
 const key=imageKey(url),local=`/img/${key}`;
 if((await db.query("select 1 from images where key=$1",[key]).catch(()=>({rowCount:0}))).rowCount)return local;
 // A logo, banner or generic share graphic is not the event's picture — the same
 // rejection the cards already apply at read time, so storing it would only waste
 // bytes the listing would never show. A photo shared by 3+ differently-titled
 // events is a cover/placeholder, not this event's picture. Either way store
 // nothing; the caller falls through to the library substitute.
 if(isGenericPicture(url)){lastPhotoStoreError="that photo looks like a logo or banner, not the event";return}
 if(await isSharedImageUrl(url)){lastPhotoStoreError="that photo is shared by several different events, not this one";return}
 try{
  const r=await fetch(url,{signal:AbortSignal.timeout(20000),headers:{"user-agent":"Mozilla/5.0 (compatible; GoToday/1.0; +https://www.mygotoday.com)"}});
  if(!r.ok){lastPhotoStoreError=`could not fetch that image (HTTP ${r.status})`;return}
  const buf=Buffer.from(await r.arrayBuffer());
  if(buf.length<2000){lastPhotoStoreError="that URL did not return a photo";return}
  if(buf.length>10_000_000){lastPhotoStoreError="that photo is too large (10 MB max)";return}
  const sharp=(await import("sharp")).default;
  const meta=await sharp(buf,{failOn:"error"}).metadata().catch(()=>null);
  if(!meta||!meta.width||!meta.height||meta.width<200||meta.height<150){lastPhotoStoreError="not a readable photo (at least 200x150)";return}
  const out=await sharp(buf,{failOn:"none"}).rotate().resize({width:800,height:1200,fit:"inside",withoutEnlargement:true}).webp({quality:66}).toBuffer();
  await db.query("insert into images(key,type,data,bytes,source_url) values($1,'image/webp',$2,$3,$4) on conflict(key) do nothing",[key,out,out.length,url.split("?")[0].slice(0,500)]);
  return local;
 }catch(e:any){lastPhotoStoreError=`could not fetch that image (${e?.message||e})`;return}
}
/** Save any picture under a given name (stock photos); returns /img/<key>, or undefined if it couldn't be fetched. */
export async function storeImage(url:string,name:string):Promise<string|undefined>{
 await schema();
 const key=createHash("sha1").update(name).digest("hex").slice(0,24),local=`/img/${key}`;
 if((await db.query("select 1 from images where key=$1",[key]).catch(()=>({rowCount:0}))).rowCount)return local;
 try{
  const r=await fetch(url,{signal:AbortSignal.timeout(20000),headers:{"user-agent":"Mozilla/5.0 (compatible; GoToday/1.0; +https://www.mygotoday.com)"}});if(!r.ok){lastStoreError=`HTTP ${r.status}`;return}
  const buf=Buffer.from(await r.arrayBuffer());if(buf.length<2000)return;
  const sharp=(await import("sharp")).default;
  const out=await sharp(buf,{failOn:"none"}).rotate().resize({width:900,height:600,fit:"cover",position:"attention"}).webp({quality:70}).toBuffer();
  await db.query("insert into images(key,type,data,bytes,source_url) values($1,'image/webp',$2,$3,$4) on conflict(key) do nothing",[key,out,out.length,url.slice(0,500)]);
  return local;
 }catch(e:any){lastStoreError=String(e?.message||e);console.log(`stock image failed: ${lastStoreError}`);return}
}

export async function getImage(key:string){
 await schema();
 return (await db.query("select type,data from images where key=$1",[key])).rows[0] as {type:string;data:Buffer}|undefined;
}

const variantCache=new Map<string,Buffer>();
/** A stored picture resized to one of IMAGE_WIDTHS (fit inside, never enlarged — an 800px original
 *  asked for 1200w comes back 800px wide). Small in-memory cache: the CDN keeps each variant for a
 *  year, so the origin only resizes once per cold start. Undefined when the key is gone or unreadable;
 *  the caller then falls back to the stored picture. */
export async function getImageVariant(key:string,width:number):Promise<{type:string;data:Buffer}|undefined>{
 const cacheKey=`${key}:${width}`;
 const cached=variantCache.get(cacheKey);
 if(cached)return{type:"image/webp",data:cached};
 const img=await getImage(key);
 if(!img)return;
 try{
  const sharp=(await import("sharp")).default;
  const out=await sharp(img.data,{failOn:"none"}).rotate().resize({width,fit:"inside",withoutEnlargement:true}).webp({quality:70}).toBuffer();
  if(variantCache.size>=100)variantCache.delete(variantCache.keys().next().value!);
  variantCache.set(cacheKey,out);
  return{type:"image/webp",data:out};
 }catch{return}
}

/** A photo someone uploaded for their event: whole picture kept (no crop), at most 1600px, WebP. Re-encoding drops
 *  the camera's hidden data (GPS location, device). Returns /img/<key>, or undefined if it isn't a readable image. */
export async function saveUpload(buf:Buffer,uploader:string):Promise<string|undefined>{
 await schema();
 try{
  const sharp=(await import("sharp")).default;
  const meta=await sharp(buf,{failOn:"error"}).metadata();
  if(!meta.width||!meta.height||meta.width<200||meta.height<150)return;
  const out=await sharp(buf,{failOn:"none"}).rotate().resize({width:1600,height:1600,fit:"inside",withoutEnlargement:true}).webp({quality:80}).toBuffer();
  const key=createHash("sha1").update(out).digest("hex").slice(0,24);
  await db.query("insert into images(key,type,data,bytes,source_url) values($1,'image/webp',$2,$3,$4) on conflict(key) do nothing",[key,out,out.length,`upload:${uploader}`]);
  return `/img/${key}`;
 }catch{return}
}
/** A photo the admin set for one event, whole (no crop) — the same fit-inside
 *  rule as saveUpload, at most 1600px, WebP. The marker in source_url
 *  ("admin:<where it came from>") is what keeps it out of purgeImages: a past
 *  event's photo would otherwise fall out of the 90-day window and be deleted.
 *  Returns /img/<key>, or undefined if it isn't a readable image. */
export let lastAdminPhotoError="";
export const ADMIN_PHOTO_SOURCE="admin:";
export function isAdminPhotoSource(s?:string|null){return !!s&&s.startsWith(ADMIN_PHOTO_SOURCE)}
export async function saveAdminPhoto(buf:Buffer,origin:string):Promise<string|undefined>{
 await schema();
 lastAdminPhotoError="";
 try{
  const sharp=(await import("sharp")).default;
  const meta=await sharp(buf,{failOn:"error"}).metadata();
  if(!meta.width||!meta.height||meta.width<200||meta.height<150){lastAdminPhotoError="not a readable photo (at least 200x150)";return}
  const out=await sharp(buf,{failOn:"none"}).rotate().resize({width:1600,height:1600,fit:"inside",withoutEnlargement:true}).webp({quality:80}).toBuffer();
  const key=createHash("sha1").update(out).digest("hex").slice(0,24);
  await db.query("insert into images(key,type,data,bytes,source_url) values($1,'image/webp',$2,$3,$4) on conflict(key) do nothing",[key,out,out.length,`admin:${origin}`.slice(0,500)]);
  return `/img/${key}`;
 }catch{lastAdminPhotoError="not a readable photo";return}
}
/** Fetch a public photo URL and store it as an admin-set photo. Returns /img/<key>,
 *  or undefined with lastAdminPhotoError explaining why (unreachable, too small,
 *  not an image). */
export async function storeAdminPhotoFromUrl(url:string):Promise<string|undefined>{
 lastAdminPhotoError="";
 let u:URL;try{u=new URL(url)}catch{lastAdminPhotoError="not a public http(s) URL";return}
 if(u.protocol!=="http:"&&u.protocol!=="https:"){lastAdminPhotoError="not a public http(s) URL";return}
 try{
  const r=await fetch(url,{signal:AbortSignal.timeout(20000),headers:{"user-agent":"Mozilla/5.0 (compatible; GoToday/1.0; +https://www.mygotoday.com)"}});
  if(!r.ok){lastAdminPhotoError=`could not fetch that image (HTTP ${r.status})`;return}
  const buf=Buffer.from(await r.arrayBuffer());
  if(buf.length<2000){lastAdminPhotoError="that URL did not return a photo";return}
  if(buf.length>10_000_000){lastAdminPhotoError="that photo is too large (10 MB max)";return}
  return saveAdminPhoto(buf,url);
 }catch(e:any){lastAdminPhotoError=`could not fetch that image (${e?.message||e})`;return}
}
/** Uploads from this person (by hashed address) in the last day, to stop someone filling the database. */
export async function uploadsToday(uploader:string){
 await schema();
 return Number((await db.query("select count(*)::int as n from images where source_url=$1 and created_at>now()-interval '1 day'",[`upload:${uploader}`])).rows[0].n);
}

/** Drop copies no event from the last few days or the future still shows. Pictures people uploaded for their own
 *  events are kept as long as the event exists (past events keep their picture for "Repost"). */
export async function purgeImages(){
 await schema();
 // Keep the copies any listing can still show: a recurring event borrows its picture from the
 // same event on another date (familyPictures reaches 90 days back), so a copy is only dead
 // once no event in that whole window points at it. (The old 3-day window deleted bytes a
 // borrowed picture still served, and the card fell back to the emoji tile.)
 const r=await db.query(`delete from images i where created_at<now()-interval '2 days' and not exists
  (select 1 from events e where e.image_url='/img/'||i.key and e.local_date>=current_date-90)
  and not exists (select 1 from stock_photos p where p.image='/img/'||i.key)
  and not exists (select 1 from community_events c where c.image='/img/'||i.key and c.status<>'deleted')
  and coalesce(i.source_url,'') not like 'admin:%'`).catch(()=>({rowCount:0}));
 return r.rowCount||0;
}

/** Which of these /img/ keys still have their bytes stored. A purge can delete a copy a
 *  borrowed picture still points at, so the listing route checks the keys it is about to
 *  serve and swaps any missing one for a library photo instead of a 404. */
export async function existingImageKeys(keys:string[]):Promise<Set<string>>{
 if(!keys.length)return new Set();
 const rows=(await db.query("select key from images where key=any($1)",[keys]).catch(()=>({rows:[]}))).rows;
 return new Set(rows.map((r:any)=>String(r.key)));
}
