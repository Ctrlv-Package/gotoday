// Full live audit (Dec 12 2026, Flamingo fix): page the public /api/events over the next
// 30 days, classify every distinct upcoming listing locally, and report the kill list.
//   npx tsx scripts/audit-live.ts [--out audit.json] [--base https://www.mygotoday.com]
// No secrets, no database access: it only reads the public API, so it classifies what the
// site actually serves today (under the OLD code, until this PR deploys).
// Classes:
//   (a) everyday-attraction — discoveryRejection "everyday-attraction": a permanent
//       attraction listed as an event. KILL (delete the row; the admin sweep endpoint
//       takes reasons:["everyday-attraction"]).
//   (b) cost — a listing at a known ticketed venue (lib/venueAdmission.ts) showing no
//       cost, or wrongly marked Free. NOT killed: this PR's serve-time fallback shows
//       the admission price on deploy, and normalize() persists it on re-ingest. Each
//       cost row is dispositioned: fixed-by-pr when venueAdmissionPrice() returns a
//       price, or stays-paid-no-amount when the event is separately ticketed with an
//       unknown price (Zoo Lights, night events, member early access) — those get
//       their amount from the fixed reader on re-read (cache v6 + priceFromText).
//   (d) paid-no-amount — the true size of the "Paid with no amount" defect: every
//       distinct upcoming listing with isFree=false AND priceText empty, at ANY venue.
//       (b) is the ticketed-venue slice of this; the rest need the reader's price
//       extraction on re-read, since only the source text states their price.
//   (c) review — description wording that gives it away as not-an-event ("open daily",
//       "every day", "anytime", permanent exhibit/animals/gardens with no program) but
//       that no discovery rule catches yet. Human judgment, NOT auto-kill: listed for
//       review with the exact wording that flagged it.
import {discoveryRejection} from "../lib/ingestion/utils";
import {admissionForVenue,EXPLICIT_FREE,venueAdmissionPrice} from "../lib/venueAdmission";

const BASE=(process.env.GOTODAY_URL||"https://www.mygotoday.com").replace(/\/$/,"");
const args=process.argv.slice(2);
const outFile=args.indexOf("--out")>=0?args[args.indexOf("--out")+1]:undefined;
const baseArg=args.indexOf("--base")>=0?args[args.indexOf("--base")+1]:undefined;
const BASE_URL=(baseArg||BASE).replace(/\/$/,"");
// One representative ZIP per area (the site searches a 25-mile radius from it).
const AREAS:Record<string,string>={"Sunrise, FL":"33326","Davie, FL":"33328","Fort Lauderdale, FL":"33301","Boca Raton, FL":"33432","Miami, FL":"33101",
 "Tampa, FL":"33602","Orlando, FL":"32801","Jacksonville, FL":"32202","Atlanta, GA":"30301",
 "Charlotte, NC":"28202","Washington, DC":"20001","Boston, MA":"02108"};
const today=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York"}).format(new Date());
type Row={id:string;title:string;date:string;venue:string;city:string;source:string;time:string;desc:string;tags:string[];priceText?:string;isFree:boolean;paid:boolean;statedCost?:string|null};
type Hit={id:string;title:string;date:string;venue:string;city:string;source:string;cls:string;reason:string;evidence:string;fix?:string};
const PERMANENT_WORDING=/\b(open (every day|daily|year[- ]round)|every day|anytime|open year[- ]round|permanent (exhibit|collection|display|gallery))\b/i;

async function main(){
 const seen=new Map<string,Row>();let calls=0;
 for(const [area,zip] of Object.entries(AREAS)){
  const r=await fetch(`${BASE_URL}/api/events?postalCode=${zip}&range=next30&today=${today}`,{headers:{"user-agent":"gotoday-audit-live"}});
  calls++;
  if(!r.ok)throw new Error(`${r.status} for ${zip}`);
  const j=await r.json();
  for(const e of j.events||[]){
   const id=String(e.id);if(seen.has(id))continue;
   seen.set(id,{id,title:e.title||"",date:e.date||"",venue:e.venue||"",city:e.city||"",source:e.source||"",time:e.time||"",desc:e.desc||"",tags:e.tags||[],priceText:e.priceText,isFree:!!e.isFree,paid:!!e.paid,statedCost:e.statedCost});
  }
  console.log(`${area}: ${seen.size} distinct so far`);
 }
 const rows=[...seen.values()];
 const kill:Hit[]=[],cost:Hit[]=[],review:Hit[]=[];
 for(const e of rows){
  const why=discoveryRejection({id:e.id,title:e.title,city:e.city,venue:e.venue,date:e.date,time:e.time,url:"",category:"",genre:"",desc:e.desc,tags:e.tags,emoji:"",source:e.source,isDiscoveryEligible:e.source==="Ticketmaster"?true:undefined} as any);
  if(why==="everyday-attraction"){kill.push({id:e.id,title:e.title,date:e.date,venue:e.venue,city:e.city,source:e.source,cls:"(a) everyday-attraction",reason:why,evidence:e.desc.slice(0,200)});continue}
  if(why){review.push({id:e.id,title:e.title,date:e.date,venue:e.venue,city:e.city,source:e.source,cls:"(c) review",reason:`discovery:${why} (still served by old code — check)`,evidence:e.desc.slice(0,200)});continue}
  const adm=admissionForVenue(e.venue);
  if(adm){
   const explicitFree=EXPLICIT_FREE.test(`${e.title} ${e.desc} ${e.priceText||""}`);
   if(!e.priceText&&!explicitFree){
    const ap=venueAdmissionPrice({venue:e.venue,title:e.title,desc:e.desc,priceText:e.priceText});
    cost.push({id:e.id,title:e.title,date:e.date,venue:e.venue,city:e.city,source:e.source,cls:"(b) cost",reason:e.isFree?"wrongly-free at a ticketed venue":"missing-cost at a ticketed venue",
     fix:ap?`fixed-by-pr: serve-time fallback + reread show "${ap}"`:"stays-paid-no-amount: separately ticketed or price unknown — fixed reader re-read (cache v6 + priceFromText)",
     evidence:`venue=${e.venue} isFree=${e.isFree} paid=${e.paid} priceText=${e.priceText||"—"} — admission ${adm.priceText||"paid, no verified price"}`});
   }
  }
  const m=e.desc.match(PERMANENT_WORDING);
  if(m&&!/festival|fair|concert|show|tour|program|workshop|class|exhibit(ion)?|market|movie|parade|feeding|encounter|demonstration|tickets?|santa|holiday|celebration/i.test(`${e.title} ${e.desc}`)){
   review.push({id:e.id,title:e.title,date:e.date,venue:e.venue,city:e.city,source:e.source,cls:"(c) review",reason:"permanent-wording in description",evidence:`"…${m[0]}…" — ${e.desc.slice(0,200)}`});
  }
 }
 const byCls=(xs:Hit[])=>{const m=new Map<string,number>();for(const x of xs)m.set(x.reason,(m.get(x.reason)||0)+1);return[...m].map(([k,v])=>`${v}× ${k}`).join("; ")};
 const byFix=(xs:Hit[])=>{const m=new Map<string,number>();for(const x of xs)m.set((x.fix||"").split(":")[0],(m.get((x.fix||"").split(":")[0])||0)+1);return[...m].map(([k,v])=>`${v}× ${k}`).join("; ")};
 // (d) The true size of the "Paid with no amount" defect: isFree=false AND priceText empty,
 // at any venue — not just the seeded ticketed ones. (b) is the seeded-venue slice of this.
 const paidNoAmount=rows.filter(e=>!e.isFree&&!e.priceText);
 const paidNoAmountSeeded=paidNoAmount.filter(e=>admissionForVenue(e.venue));
 console.log(`\naudit: ${rows.length} distinct upcoming listings checked (${calls} API calls, next 30 days from ${today})`);
 console.log(`PAID-NO-AMOUNT (d) isFree=false AND priceText empty: ${paidNoAmount.length} (${paidNoAmountSeeded.length} at seeded ticketed venues, ${paidNoAmount.length-paidNoAmountSeeded.length} elsewhere — reader re-read only)`);
 console.log(`KILL (a) everyday-attraction: ${kill.length}${kill.length?` — ${byCls(kill)}`:""}`);
 for(const h of kill)console.log(`  KILL ${h.id} ${h.date} [${h.venue} — ${h.source}] ${h.title} :: ${h.evidence}`);
 console.log(`COST (b) at ticketed venues: ${cost.length}${cost.length?` — ${byCls(cost)}; ${byFix(cost)}`:""}`);
 for(const h of cost)console.log(`  COST ${h.id} ${h.date} [${h.venue} — ${h.source}] ${h.title} :: ${h.fix} :: ${h.evidence}`);
 console.log(`REVIEW (c): ${review.length}${review.length?` — ${byCls(review)}`:""}`);
 for(const h of review)console.log(`  REVIEW ${h.id} ${h.date} [${h.venue} — ${h.source}] ${h.title} :: ${h.evidence}`);
 if(outFile){const {writeFileSync}=await import("fs");writeFileSync(outFile,JSON.stringify({base:BASE_URL,today,checked:rows.length,paidNoAmount:paidNoAmount.map(e=>({id:e.id,title:e.title,date:e.date,venue:e.venue,source:e.source,paid:e.paid})),kill,cost,review},null,2));console.log(`wrote ${outFile}`)}
}
main().catch(e=>{console.error(e);process.exit(1)});
