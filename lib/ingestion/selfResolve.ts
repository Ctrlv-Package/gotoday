// Quarantine + flag self-resolution (admin automation chunk 3, Jan 1, 2027): the step that used
// to wait for a person pressing {reapply} in /api/admin/quarantine now runs inside ingestion,
// once per source right after that source's records land (persist.ts runSource). It re-applies
// today's rules to the source's held (status='quarantine') and flagged (live, carrying a
// quarantine_reason) rows, using the rows' own stored fields — the same checks the admin
// route ran by hand:
//
// - a listing the discovery filter rejects now is deleted (it can never come back: the same
//   filter rejects it at validation on every future read);
// - a borrowed picture comes off (the photo pipeline gives the card a matching library photo);
// - a Family/Kids label with no family signal in the listing comes off — or stays, if the
//   signal is there now — and the row then publishes / its flag clears;
// - a hold carrying a reason this fixer cannot settle (a sweep-set "announcement", a legacy
//   "new-source", a future code) is NOT blanket-published the way the manual reapply did it:
//   it stays held, and once it has been held longer than QUARANTINE_AUTO_REJECT_DAYS it is
//   rejected exactly the way an admin rejection rejects — the title is recorded in
//   rejected_titles so no future read resurrects it, and its other dates are dropped.
//   A flag with an unsettleable reason on a live row simply stays: a flag is a note, not a
//   hold, and the admin override (the quarantine route, unchanged) can still clear it.
//
// The live-card sweep stays a DRY RUN here: what today's discovery filter would remove from
// this source's upcoming live cards is counted and logged, so a bad rule shows up as a spike
// in the log before it ever deletes at scale. Deleting live cards stays an admin action.
//
// Everything here is best-effort: a row that errors is skipped, the step never fails a run,
// and every automatic decision is counted in one log line per source.
import {db} from "../db";
import {discoveryRejection} from "./utils";
import {hasFamilySignal} from "../quality/signals";

/** How long a hold the fixer cannot settle may sit before it rejects itself. Conservative on
 *  purpose (the plan's instruction): a fortnight of ingestion runs gets every chance to
 *  settle the row first, and a rejection is remembered by title, never silent. */
export const QUARANTINE_AUTO_REJECT_DAYS=14;

/** The reason codes planResolution knows how to settle. Anything else keeps the row held
 *  (or flagged) until it ages out above — new codes fail closed, never auto-publish. */
const FIXABLE_REASONS=new Set(["borrowed-image","family-no-signal"]);

export type HeldRow={id:number;status:string;quarantine_reason:string|null;title:string;description:string|null;tags:string[]|null;category:string|null;age_min:number|null;age_max:number|null;venue:string|null;source:string|null;quarantined_at:Date|string|null};

export type ResolutionPlan=
 |{action:"delete"}   // the discovery filter rejects the listing now
 |{action:"reject"}   // held past the auto-reject age with a reason the fixer can't settle
 |{action:"keep"}     // not auto-settled (yet): an unsettleable reason, still within its age
 |{action:"publish"|"clear-flag";clearImage:boolean;stripFamily:boolean};

/** Decide one held/flagged row from its stored fields. Pure: the caller runs the SQL. */
export function planResolution(r:HeldRow,now:Date):ResolutionPlan{
 if(discoveryRejection({title:r.title,desc:r.description,tags:r.tags||[],source:r.source} as any))return{action:"delete"};
 const reasons=String(r.quarantine_reason||"").split(",").filter(Boolean);
 if(!reasons.length)return{action:"keep"};
 if(reasons.some(c=>!FIXABLE_REASONS.has(c))){
  if(r.status==="quarantine"&&r.quarantined_at&&now.getTime()-new Date(r.quarantined_at).getTime()>QUARANTINE_AUTO_REJECT_DAYS*86400e3)return{action:"reject"};
  return{action:"keep"};
 }
 // Every reason is fixable: take the borrowed picture off, and take the Family/Kids label
 // off unless the listing itself carries a family signal now. What remains publishes (a
 // held row) or simply loses its note (a live row).
 const stripFamily=reasons.includes("family-no-signal")&&!hasFamilySignal(r.title,r.description??undefined,r.tags||[],r.venue??undefined,{ageMin:r.age_min,ageMax:r.age_max});
 return{action:r.status==="quarantine"?"publish":"clear-flag",clearImage:reasons.includes("borrowed-image"),stripFamily};
}

export type SelfResolveCounts={published:number;flagsCleared:number;removed:number;rejected:number};

/** Settle this source's held and flagged rows against today's rules, then dry-run the
 *  live-card sweep for the same source. Never throws. */
export async function selfResolveSource(sourceId:number,sourceName?:string):Promise<SelfResolveCounts>{
 const out:SelfResolveCounts={published:0,flagsCleared:0,removed:0,rejected:0};
 const label=sourceName||String(sourceId);
 try{
  const {rows}=await db.query(`select e.id,e.title,e.description,e.tags,e.age_min,e.age_max,e.category,e.status,e.quarantine_reason,e.quarantined_at,s.name as source,v.name as venue from events e left join sources s on s.id=e.source_id left join venues v on v.id=e.venue_id where e.source_id=$1 and e.quarantine_reason is not null and e.status in ('active','quarantine')`,[sourceId]);
  const now=new Date();
  for(const r of rows as HeldRow[]){
   try{
    const plan=planResolution(r,now);
    if(plan.action==="keep")continue;
    if(plan.action==="delete"){await db.query("delete from events where id=$1",[r.id]);out.removed++;continue}
    if(plan.action==="reject"){
     // The admin rejection, verbatim: remember the title for this source, drop its other dates.
     await db.query("create table if not exists rejected_titles(source_id bigint not null,title_key text not null,created_at timestamptz default now(),primary key(source_id,title_key))");
     await db.query(`insert into rejected_titles(source_id,title_key) select source_id,trim(regexp_replace(lower(title),'[^a-z0-9]+',' ','g')) from events where id=$1 on conflict do nothing`,[r.id]);
     const del=await db.query(`delete from events e using events x where x.id=$1 and e.source_id=x.source_id and e.title=x.title`,[r.id]);
     out.rejected+=del.rowCount??1;continue;
    }
    if(plan.clearImage)await db.query("update events set image_url=null where id=$1",[r.id]);
    if(plan.stripFamily){
     const allAges=r.age_min!=null&&r.age_max!=null&&r.age_min<=2&&r.age_max>=18;
     await db.query(`update events set tags=array(select t from unnest(tags) t where lower(btrim(t)) not in ('family','families','kids','children','all ages','everyone','youth','family friendly')),
      category=case when category='Family' then 'Local' else category end,is_family_friendly=false,is_kids_activity=false${allAges?",age_min=null,age_max=null":""} where id=$1`,[r.id]);
    }
    await db.query("update events set status='active',quarantine_reason=null,quarantined_at=null where id=$1",[r.id]);
    if(plan.action==="publish")out.published++;else out.flagsCleared++;
   }catch{/* one row's resolution never stops the rest */}
  }
 }catch{/* self-resolution never fails ingestion */}
 // The sweep, as a dry run only (see the header): count, log, delete nothing.
 try{
  const {rows}=await db.query(`select e.title,e.description,e.tags,s.name as source from events e left join sources s on s.id=e.source_id
   where e.source_id=$1 and e.status='active' and e.local_date>=current_date - 1`,[sourceId]);
  const by:Record<string,number>={};let n=0;
  for(const r of rows){
   const why=discoveryRejection({title:r.title,desc:r.description,tags:r.tags||[],source:r.source,isDiscoveryEligible:/ticketmaster/i.test(String(r.source||""))?true:undefined} as any);
   if(why){by[why]=(by[why]||0)+1;n++}
  }
  if(n)console.log(`ingestion ${label}: sweep dry run — ${n} live cards would be removed (${Object.entries(by).map(([k,v])=>`${k}:${v}`).join(", ")})`);
 }catch{/* the dry run is a log line, nothing more */}
 if(out.published||out.flagsCleared||out.removed||out.rejected)
  console.log(`ingestion ${label}: quarantine self-resolve — published ${out.published}, flags cleared ${out.flagsCleared}, removed ${out.removed}, auto-rejected ${out.rejected}`);
 return out;
}
