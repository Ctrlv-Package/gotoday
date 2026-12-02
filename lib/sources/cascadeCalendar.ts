// College calendars built on Hannon Hill Cascade CMS publish every event as one JSON file (e.g.
// calendar.broward.edu/_data/current-live.json): {events:[{title,url,startDate:"2026-12-13T17:00-0500",endDate,
// description,image:{url},filter1:[audiences],filter2:[types],filter3:[campuses],filter4:[departments/venues]}]}.
// Only public-facing events are kept: open to "Community", not virtual, not information sessions, meetings,
// procurement notices or ceremonies.
import type {EventRecord} from "../ingestion/types";
import {fetchRetry} from "../http";
import {stripHtml,slug} from "../ingestion/utils";
import {decodeEntities} from "../html";

export type CascadeConfig={url:string;source:string;idPrefix:string;city:string;venue:string;
 /** campus (filter3) -> "City, ST|street address" */ places?:Record<string,string>;
 /** filter4 values that are public venues on campus (Bailey Hall, a planetarium): used as the venue name */ rooms?:string[]};

const NOT_PUBLIC_TYPE=/^(information session|meeting|admissions|workshops? & trainings?|academic)$/i;
const NOT_PUBLIC_DEPT=/^(procurement|institutional events|employment solutions|career services)$/i;
const NOT_PUBLIC_TITLE=/\b(pinning|commencement|graduation|convocation|information session|info session|orientation|solicitation|rfp|itn|bid|negotiation|deadline|due date|registration|advising|enrollment)\b/i;

export function parseCascade(json:any,cfg:CascadeConfig,startDate:string,endDate:string):EventRecord[]{
 const out:EventRecord[]=[],rooms=(cfg.rooms||[]).map(r=>r.toLowerCase());
 for(const e of Array.isArray(json?.events)?json.events:[]){
  const aud:string[]=e.filter1||[],type:string[]=e.filter2||[],campus:string[]=e.filter3||[],dept:string[]=e.filter4||[];
  if(!aud.some(a=>/community/i.test(a)))continue;
  if(campus.some(c=>/virtual/i.test(c))||!campus.length)continue;
  if(type.length&&type.every(t=>NOT_PUBLIC_TYPE.test(t)))continue;
  if(dept.some(d=>NOT_PUBLIC_DEPT.test(d)))continue;
  const title=decodeEntities(stripHtml(String(e.title||""))).trim();
  if(title.length<3||NOT_PUBLIC_TITLE.test(title))continue;
  const m=String(e.startDate||"").match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);if(!m)continue;
  const date=m[1];if(date<startDate||date>endDate)continue;
  const allDay=String(e.allDay)==="true",em=String(e.endDate||"").match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  const place=(campus.map(c=>cfg.places?.[c]).find(Boolean)||"").split("|");
  const room=dept.find(d=>rooms.includes(d.toLowerCase()));
  const venue=room?room:campus[0]&&!/other/i.test(campus[0])?`${cfg.venue} ${campus[0]}`:cfg.venue;
  const desc=decodeEntities(stripHtml(String(e.description||""))).trim();
  const blob=`${title} ${desc} ${type.join(" ")} ${dept.join(" ")}`;
  const arts=/\b(concert|symphony|jazz|music|band|choir|dance|ballet|nutcracker|theat(er|re)|film|showcase|recital|opera|art|gallery|exhibit)\b/i.test(blob);
  const music=/\b(concert|symphony|jazz|music|band|choir|recital|opera)\b/i.test(blob);
  const science=/\b(planetarium|astronomy|stars?|science)\b/i.test(blob);
  const kids=/\b(kids?|children|family|families)\b/i.test(blob);
  out.push({id:`${cfg.idPrefix}-${slug(title+"-"+date+"-"+m[2])}`,title,city:place[0]||cfg.city,venue,address:place[1]||undefined,date,
   time:allDay?"":m[2]+":00",endTime:!allDay&&em&&em[1]===date?em[2]+":00":undefined,url:String(e.url||cfg.url),sourceUrl:cfg.url,
   image:e.image?.url||undefined,category:music?"Music":science?"Family":arts?"Arts & Theatre":"Community",genre:science?"Planetarium":arts?"Performance":"College Event",
   desc:desc||`${cfg.source} event.`,tags:[...(music?["Music"]:science?["Educational"]:arts?["Arts & Theatre"]:[]),...(kids?["Family"]:[]),"Local"],
   emoji:science?"🔭":arts?"🎭":"🎓",source:cfg.source});
 }
 return out;
}

export async function fetchCascade(cfg:CascadeConfig,startDate:string,endDate:string):Promise<EventRecord[]>{
 const r=await fetchRetry(cfg.url,{headers:{"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",Accept:"application/json"},cache:"no-store"});
 if(!r.ok)throw new Error(`HTTP ${r.status} from ${new URL(cfg.url).host}`);
 return parseCascade(await r.json(),cfg,startDate,endDate);
}
