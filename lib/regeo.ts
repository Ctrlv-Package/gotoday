// Map-point repair — the logic behind POST /api/admin/regeo, shared with the scheduled
// ingestion run. Three repairs for points saved before towns had real centers and named
// places were looked up:
// - towns: each town's center from OpenStreetMap; events still sitting on the old
//   (ZIP-average) center move to the real one.
// - venues: upcoming events at a named place that still sit on their town's center get
//   the place's own point.
// - igtowns: Instagram events saved with a clipped town ("West, FL" for Weston) get the
//   town their post named, and a map point in that town.
// Each step used to heal one batch per call — the route's own instruction was "call again
// until 'left' is 0", a human as a loop. The batches below are unchanged; drainRegeo is
// the loop, driving a step until its backlog is 0 or its time budget runs out, and the
// ingestion run calls it after the source work so the backlog drains on its own.
import {db} from "./db";
import {townCenter,venueCoords,cityCoords,setLookupLimit} from "./ingestion/geocode";

export type RegeoStep="towns"|"venues"|"igtowns";

/** One towns batch: up to 150 towns get their real center; events/venues sitting exactly
 *  on a center that moved >0.3 mi follow it. `left` = towns still awaiting a real center. */
export async function regeoTownsBatch(deadline:number):Promise<{processed:number,moved:number,left:number,changed:string[]}>{
 const {rows}=await db.query("select key,latitude,longitude from places where key not like 'venue:%' and coalesce(method,'')<>'osm2' order by key limit 150");
 let moved=0,processed=0;const out:string[]=[];
 for(const r of rows){
  if(Date.now()>deadline)break;processed++;
  const c=await townCenter(r.key);
  await db.query("update places set latitude=coalesce($2,latitude),longitude=coalesce($3,longitude),method='osm2',updated_at=now() where key=$1",[r.key,c?.latitude??null,c?.longitude??null]);
  if(c&&r.latitude!=null){
   const shift=Math.hypot((c.latitude-r.latitude)*69,(c.longitude-r.longitude)*69*Math.cos(c.latitude*Math.PI/180));
   if(shift>0.3){
    const u=await db.query("update events set latitude=$1,longitude=$2 where latitude=$3 and longitude=$4 and lower(regexp_replace(btrim(coalesce(city,'')),'\\s+',' ','g'))=$5",[c.latitude,c.longitude,r.latitude,r.longitude,r.key]);
    await db.query("update venues set latitude=$1,longitude=$2 where latitude=$3 and longitude=$4",[c.latitude,c.longitude,r.latitude,r.longitude]);
    moved+=u.rowCount||0;out.push(`${r.key}: ${shift.toFixed(1)} mi, ${u.rowCount} events`);
   }
  }
 }
 const left=(await db.query("select count(*)::int n from places where key not like 'venue:%' and coalesce(method,'')<>'osm2'")).rows[0].n;
 return{processed,moved,left,changed:out};
}

/** One venues batch: up to 200 venue groups (by event count) get their own point.
 *  `left` = venue groups still sitting on their town's center after this batch — counted
 *  with the same rules as the batch query, so the drain loop sees the true backlog (the
 *  route used to report only what was left inside its own 200-row window). */
export async function regeoVenuesBatch(deadline:number):Promise<{processed:number,tried:number,moved:number,left:number,found:string[]}>{
 setLookupLimit(1000);
 // Upcoming events at a named place (no street address) whose point is exactly their town's center.
 const {rows}=await db.query(`select v.id as venue_id,v.name,e.city,min(e.latitude) as lat,min(e.longitude) as lng
  from events e join venues v on v.id=e.venue_id join places p on p.key=lower(regexp_replace(btrim(coalesce(e.city,'')),'\\s+',' ','g'))
  where e.status='active' and e.local_date>=current_date and e.latitude=p.latitude and e.longitude=p.longitude and (v.address is null or v.address !~ '\\d')
    and not exists(select 1 from places q where q.key='venue:'||lower(v.name)||'|'||lower(e.city))
  group by v.id,v.name,e.city order by count(*) desc limit 200`);
 let tried=0,moved=0;const out:string[]=[];
 for(const r of rows){
  if(Date.now()>deadline)break;tried++;
  const p=await venueCoords(r.name,r.city);if(!p)continue;
  const u=await db.query("update events set latitude=$1,longitude=$2 where venue_id=$3 and latitude=$4 and longitude=$5",[p.latitude,p.longitude,r.venue_id,r.lat,r.lng]);
  await db.query("update venues set latitude=$1,longitude=$2 where id=$3",[p.latitude,p.longitude,r.venue_id]);
  moved+=u.rowCount||0;out.push(`${r.name} (${r.city}) → ${u.rowCount} events`);
 }
 const left=(await db.query(`select count(*)::int n from (select v.id,e.city
  from events e join venues v on v.id=e.venue_id join places p on p.key=lower(regexp_replace(btrim(coalesce(e.city,'')),'\\s+',' ','g'))
  where e.status='active' and e.local_date>=current_date and e.latitude=p.latitude and e.longitude=p.longitude and (v.address is null or v.address !~ '\\d')
    and not exists(select 1 from places q where q.key='venue:'||lower(v.name)||'|'||lower(e.city))
  group by v.id,e.city) t`)).rows[0].n;
 return{processed:tried,tried,moved,left,found:out};
}

/** One igtowns batch: up to 2000 Instagram rows after the `after` cursor. `last` is the
 *  cursor for the next batch (null when this one was empty). */
export async function regeoIgtownsBatch(after:number,deadline:number):Promise<{processed:number,checked:number,fixed:number,last:number|null,examples:string[]}>{
 const {rows}=await db.query(`select e.id,e.title,e.local_date::text d,e.city,e.official_url,v.name venue,c.params from events e join sources s on s.id=e.source_id join source_configs c on c.name=s.name left join venues v on v.id=e.venue_id
  where c.platform='instagram' and e.local_date>=current_date and e.updated_at>'2026-10-27T17:00:00Z' and e.id>$1 order by e.id limit 2000`,[after]);
 const urls=[...new Set(rows.map((r:any)=>r.official_url).filter(Boolean))];
 const posts=new Map((await db.query("select permalink,extracted from social_posts where permalink=any($1)",[urls])).rows.map((r:any)=>[r.permalink,r.extracted]));
 let fixed=0;const out:string[]=[];
 for(const r of rows){
  if(Date.now()>deadline)break;
  const ex:any[]=Array.isArray(posts.get(r.official_url))?posts.get(r.official_url):[];
  const hit=ex.find(x=>x?.date===r.d&&x?.town)||ex.find(x=>x?.town);
  const st=String(r.params?.city||"").split(",")[1]?.trim()||"FL";
  const town=String(hit?.town||"").trim().replace(/(?:,\s*|\s+)(?:AL|CT|DC|DE|FL|GA|MA|MD|ME|NC|NH|NJ|NY|PA|RI|SC|VA|VT|WV)$/,"").replace(/,?\s+(?:Florida|New Jersey|New York|Georgia|Virginia|Maryland|Pennsylvania|Connecticut|Massachusetts|North Carolina|South Carolina)$/i,"").trim();
  const city=town&&/^[A-Za-z .'-]{3,40}$/.test(town)?`${town}, ${st}`:String(r.params?.city||r.city);
  if(!city||city===r.city)continue;
  const pt=(r.venue?await venueCoords(r.venue,city).catch(()=>null):null)||await cityCoords(city).catch(()=>null);
  await db.query("update events set city=$2,latitude=coalesce($3,latitude),longitude=coalesce($4,longitude) where id=$1",[r.id,city,pt?.latitude??null,pt?.longitude??null]);
  fixed++;out.push(`${r.city} → ${city}`);
 }
 return{processed:rows.length,checked:rows.length,fixed,last:rows.length?rows[rows.length-1].id:null,examples:out};
}

export type RegeoDrainResult={step:RegeoStep,batches:number,moved:number,left:number,changed:string[],tried:number,found:string[],checked:number,fixed:number,last:number|null,examples:string[]};

/** Drive one repair step until its backlog is 0 or the time budget runs out — the loop a
 *  person used to be, calling the admin route again and again. A batch that processes
 *  nothing also stops the drain (a stale count must not spin it). The towns `redo`
 *  (re-derive every non-venue place from scratch) runs once, before the first batch. */
export async function drainRegeo(step:RegeoStep,budgetMs:number,opts:{redo?:boolean,after?:number}={}):Promise<RegeoDrainResult>{
 const deadline=Date.now()+Math.max(1e3,budgetMs);
 const out:RegeoDrainResult={step,batches:0,moved:0,left:0,changed:[],tried:0,found:[],checked:0,fixed:0,last:null,examples:[]};
 if(step==="towns"){
  await db.query("alter table places add column if not exists method text").catch(()=>{});
  if(opts.redo){await db.query("update places set method=null where key not like 'venue:%'");await db.query("delete from places where key like 'venue:%'")}
  for(;;){
   const b=await regeoTownsBatch(deadline);out.batches++;out.moved+=b.moved;out.left=b.left;out.changed.push(...b.changed);
   if(b.left<=0||b.processed===0||Date.now()>deadline)break;
  }
 }else if(step==="venues"){
  for(;;){
   const b=await regeoVenuesBatch(deadline);out.batches++;out.tried+=b.tried;out.moved+=b.moved;out.left=b.left;out.found.push(...b.found);
   if(b.left<=0||b.processed===0||Date.now()>deadline)break;
  }
 }else{
  let after=opts.after||0;
  for(;;){
   const b=await regeoIgtownsBatch(after,deadline);out.batches++;out.checked+=b.checked;out.fixed+=b.fixed;out.examples.push(...b.examples);
   if(b.last!=null)out.last=b.last;
   if(b.checked<2000||b.last==null||Date.now()>deadline)break;
   after=b.last;
  }
 }
 return out;
}
