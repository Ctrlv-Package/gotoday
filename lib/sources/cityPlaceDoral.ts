// CityPlace Doral's events page is a JS SPA, so the page itself carries nothing to scrape —
// but the property's public JSON API needs no key and returns everything the flyer lacks:
// exact end times, full descriptions, images, canonical event pages.
//   https://api.mallmaverick.com/properties/803/events
// Verified Dec 12, 2026: 4 active events. Two are single-day (Christmas Race 10K/5K,
// Holiday Carnival); two are multi-day spans (Season of Sparkle Dec 1–Jan 1, Sunday Market
// Sep 20–Dec 28) — a span never sets an end time, only a description/page/image for a flyer
// event on a day inside it. The API carries no price field, so this adapter never touches cost.
import {fetchRetry} from "../http";
import {richText} from "../ingestion/utils";
import type {FeedEvent} from "./feedEnrich";

export const CITYPLACE_DORAL_USERNAME="cityplacedoral";
export const CITYPLACE_DORAL_API_URL="https://api.mallmaverick.com/properties/803/events";
const TZ="America/New_York";
const UA={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"};
const localDay=(d:Date)=>new Intl.DateTimeFormat("en-CA",{timeZone:TZ,year:"numeric",month:"2-digit",day:"2-digit"}).format(d);
const localTime=(d:Date)=>new Intl.DateTimeFormat("en-GB",{timeZone:TZ,hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).format(d);

export function doralRowToFeed(row:any):FeedEvent|null{
 if(!row||row.status!=="active")return null;
 const st=new Date(String(row.start_date||"")),en=new Date(String(row.end_date||""));
 if(isNaN(+st)||isNaN(+en))return null;
 const title=String(row.name||"").trim();if(title.length<3)return null;
 const date=localDay(st),endDate=localDay(en),sameDay=endDate===date;
 const desc=richText(String(row.plain_text_description||row.description||"")).trim().slice(0,1000);
 const url=String(row.url||"").replace(/^(https?:\/\/[^/]+)\/+/,"$1/");
 return{title,date,endDate:sameDay?undefined:endDate,time:localTime(st),
  endTime:sameDay&&localTime(en)>localTime(st)?localTime(en):undefined,
  venue:"CityPlace Doral",desc:desc||undefined,url:/^https?:/.test(url)?url:undefined,
  image:/^https?:/.test(String(row.image_url||""))?String(row.image_url):undefined};
}

export async function fetchCityPlaceDoralFeed():Promise<FeedEvent[]>{
 const r=await fetchRetry(CITYPLACE_DORAL_API_URL,{headers:{...UA,Accept:"application/json"},cache:"no-store"},2,60000);
 if(!r.ok)throw new Error(`HTTP ${r.status} from api.mallmaverick.com`);
 const d:any=await r.json().catch(()=>null);
 if(!Array.isArray(d))throw new Error("CityPlace Doral API didn't answer with events");
 return d.map(doralRowToFeed).filter((x):x is FeedEvent=>!!x);
}
