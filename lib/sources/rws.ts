// "RWS Events Calendar" (a WordPress events plugin some libraries moved to, e.g. Trenton Free Public Library): its
// events are a WordPress content type with start/end and weekly recurrence in post meta, read from /wp-json/wp/v2/rws_event.
import type {EventRecord} from "../ingestion/types";
import {fetchRetry} from "../http";
import {stripHtml,richText} from "../ingestion/utils";
import {decodeEntities} from "../html";

export type RwsConfig={url:string;source:string;idPrefix:string;city:string;venue:string};
const UA={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",Accept:"application/json"};
const DAYS=["sun","mon","tue","wed","thu","fri","sat"];

export async function fetchRws(cfg:RwsConfig,startDate:string,endDate:string):Promise<EventRecord[]>{
 const origin=new URL(cfg.url).origin,out:EventRecord[]=[];
 for(let page=1;page<=10;page++){
  const r=await fetchRetry(`${origin}/wp-json/wp/v2/rws_event?per_page=100&page=${page}`,{headers:UA,cache:"no-store"});
  if(!r.ok){if(page===1)throw new Error(`HTTP ${r.status} from ${new URL(origin).host} events API`);break}
  const rows:any[]=await r.json().catch(()=>[]);if(!Array.isArray(rows)||!rows.length)break;
  for(const p of rows){
   const m=p.meta||{},start=String(m._rws_start||""),end=String(m._rws_end||"");
   if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(start))continue;
   const title=decodeEntities(stripHtml(p.title?.rendered||"")).trim();if(title.length<3)continue;
   const labels=Object.values(p.taxonomy_info||{}).flat().map((x:any)=>String(x?.label||""));
   const kids=labels.some(l=>/kid|child|teen|tween|famil|youth|baby|toddler/i.test(l)),adults=labels.some(l=>/adult/i.test(l))&&!kids;
   // Dates: the first one, plus weekly repeats until the "until" date (skipping listed skip dates).
   const first=start.slice(0,10),time=start.slice(11,16)+":00",endTime=end.slice(0,10)===first?end.slice(11,16)+":00":undefined;
   const dates=[first];
   if(m._rws_recurrence==="weekly"){
    const until=String(m._rws_recurrence_until||"").slice(0,10)||endDate,step=Math.max(1,Number(m._rws_recurrence_interval)||1);
    const wd=String(m._rws_recurrence_weekdays||"").toLowerCase().split(/[,\s]+/).filter(Boolean);
    const skip=new Set(String(m._rws_recurrence_skip_dates||"").split(/[,\s]+/).filter(Boolean));
    const d=new Date(first+"T12:00:00Z");
    for(let i=1;i<=7*60;i++){d.setUTCDate(d.getUTCDate()+1);const ds=d.toISOString().slice(0,10);if(ds>until||ds>endDate)break;
     const weeks=Math.floor(i/7),day=DAYS[d.getUTCDay()];
     if((wd.length?wd.some(w=>day.startsWith(w.slice(0,3))):i%7===0)&&weeks%step===0&&!skip.has(ds))dates.push(ds)}
   }
   const desc=richText(String(p.content?.rendered||p.excerpt?.rendered||"")).slice(0,3000);
   for(const date of dates){
    if(date<startDate||date>endDate)continue;
    out.push({id:`${cfg.idPrefix}-${p.id}-${date}`,title,date,time,endTime,city:cfg.city,venue:cfg.venue,url:String(p.link||cfg.url),sourceUrl:cfg.url,
     image:typeof p.featured_image_src_large==="string"&&/^https?:/.test(p.featured_image_src_large)?p.featured_image_src_large:undefined,
     category:kids?"Family":"Local",genre:"Library Program",desc:desc||`${title} at ${cfg.venue}.`,
     tags:[...(kids?["Kids"]:[]),...(adults?["Adults"]:[]),"Library","Indoor","Free"],emoji:kids?"🧸":"📚",source:cfg.source,isFree:true,priceText:"Free",eventType:"event"} as EventRecord);
   }
  }
  if(rows.length<100)break;
 }
 return out;
}
