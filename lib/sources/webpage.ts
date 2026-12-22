// Any web page that lists events in plain text, with no calendar feed or schema.org data behind it — a church's
// festival page, a club's "upcoming events" page, a fair's site (often Wix or a hand-built page). The page's text is
// read by the same free AI reader as Instagram posts (lib/sources/instagram readPageText); it only re-reads when the
// page changes.
import type {EventRecord} from "../ingestion/types";
import {fetchRetry} from "../http";
import {readPageText} from "./instagram";
import {decodeEntities} from "../html";
import {costFromPage,priceFromText} from "../ingestion/utils";
import {parseTimeRange} from "./opencities";

export type WebpageConfig={url:string;source:string;idPrefix:string;city:string;venue:string;address?:string};
const UA={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36","Accept":"text/html,*/*;q=0.8","Accept-Language":"en-US,en;q=0.9"};
const slug=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,50);

/** The event cards on a list page link to each event's own page, keyed by the
 *  event's title: the link the detail-page enrichment follows. Same-origin links
 *  only; the card's first text line is its title. */
export function eventDetailLinks(html:string,base:string):Map<string,string>{
 const out=new Map<string,string>();let origin="";try{origin=new URL(base).origin}catch{return out}
 for(const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
  let href="";try{href=new URL(m[1].replace(/&amp;/g,"&"),base).toString()}catch{continue}
  if(!href.startsWith(origin)||href===base)continue;
  const title=m[2].replace(/<[^>]+>/g,"\n").split("\n").map(s=>decodeEntities(s).trim()).find(s=>s.length>=3);
  if(!title)continue;
  const k=slug(title);if(k&&!out.has(k))out.set(k,href);
 }
 return out;
}

/** What an event's own page states that its list page didn't: the end of a time
 *  range ("6:00 PM – 10:00 PM", "Hours: 6:00 PM to 10:00 PM") and a price
 *  ("Admission: $10 per vehicle"). The end is trusted only when the range starts
 *  when the event starts — a "9 AM - 5 PM" in the text is opening hours, not the
 *  event — so `start` (the event's own "HH:MM:SS", or "" when unknown) is required
 *  for an end to come back at all. A price needs no start to be trusted. */
export function detailFacts(text:string,html:string,start:string):{end?:string;price?:string}{
 const r=start?parseTimeRange(text):null;
 const end=r&&r.start===start?r.end:undefined;
 const price=priceFromText(text)||costFromPage(html);
 return{end,price};
}

/** Fill the gaps the list page left: for events missing an end time or a price,
 *  open the event's own page (at most 8, soonest first) and take the end of its
 *  time range and its price from the visible text. The reader's values always win;
 *  a page that can't be read leaves the record as the reader left it — a missed
 *  detail page never fails the source. */
export async function enrichWebpageDetails(events:EventRecord[],links:Map<string,string>):Promise<EventRecord[]>{
 const need=events.filter(e=>(!e.endTime||!e.priceText)&&links.has(slug(e.title)))
  .sort((a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time)).slice(0,8);
 for(const e of need){
  try{
   const r=await fetchRetry(links.get(slug(e.title))!,{headers:UA,cache:"no-store"},1,20000);
   if(!r.ok)continue;
   const h=await r.text(),f=detailFacts(pageText(h),h,e.time||"");
   if(!e.endTime&&f.end&&e.time&&f.end>e.time)e.endTime=f.end;
   if(!e.priceText&&f.price)e.priceText=f.price;
  }catch(err:any){console.log(`webpage detail ${e.title}: ${String(err?.message||err).slice(0,160)}`)}
 }
 return events;
}

/** The words a visitor sees: no scripts, styles, menus' markup; collapsed; capped (the event is near the top). */
export function pageText(html:string):string{
 const body=html.replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi," ").replace(/<!--[\s\S]*?-->/g," ")
  .replace(/<(br|p|div|li|h[1-6]|tr|section)\b[^>]*>/gi,"\n").replace(/<[^>]+>/g," ");
 return decodeEntities(body).split("\n").map(l=>l.replace(/[ \t\u00a0\u200b]+/g," ").trim()).filter(l=>l.length>1).join("\n").replace(/\n{2,}/g,"\n").slice(0,12000);
}

export async function fetchWebpage(cfg:WebpageConfig,startDate:string,endDate:string):Promise<EventRecord[]>{
 const r=await fetchRetry(cfg.url,{headers:UA,cache:"no-store"},2,45000);
 if(!r.ok)throw new Error(`HTTP ${r.status} from ${new URL(cfg.url).host}`);
 const html=await r.text();
 const text=pageText(html);
 if(text.length<80)throw new Error(`No readable text on ${new URL(cfg.url).host}`);
const ogImage=(h:string)=>h.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i)?.[1]||h.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i)?.[1];
 // The page's share picture is often the site-wide one (a parish or club logo on every page): use it only when it's not
 // the home page's too, and never when it says logo/icon. Otherwise the card gets a fitting stock photo.
 let image=ogImage(html);
 if(image&&/logo|icon|favicon|avatar|seal|crest/i.test(image))image=undefined;
 if(image){const home=new URL("/",cfg.url).toString();
  if(home!==cfg.url){const hh=await fetchRetry(home,{headers:UA,cache:"no-store"},1,20000).then(r=>r.ok?r.text():"").catch(()=>"");if(hh&&ogImage(hh)===image)image=undefined}else image=undefined}
 const found=await readPageText(text,cfg.url,cfg.venue,cfg.city);
 const st=cfg.city.split(",")[1]?.trim()||"";
 const out:EventRecord[]=[],seen=new Set<string>();
 for(const e of found){
  if(e.cancelled||e.date<startDate||e.date>endDate)continue;
  const title=String(e.title||"").trim();if(title.length<3)continue;
  const id=`${cfg.idPrefix}-${slug(title)}-${e.date}`;if(seen.has(id))continue;seen.add(id);
  const t=(x?:string)=>x&&/^\d{2}:\d{2}$/.test(x)?x+":00":undefined;
  const time=t(e.start)||"",end=t(e.end);
  const family=e.kids===true,forKids=e.forKids===true;
  out.push({id,title,date:e.date,time,endTime:end&&time&&end>time?end:undefined,
   city:e.town&&st?`${e.town}, ${st}`:cfg.city,venue:(e.place||cfg.venue).slice(0,120),address:e.place?undefined:cfg.address,
   url:cfg.url,sourceUrl:cfg.url,image:image&&/^https?:/.test(image)?image:undefined,
   category:family?"Family":"Local",genre:"Venue Event",desc:(e.summary||"").trim()||`${title} at ${cfg.venue}.`,
   tags:[...(family?["Family"]:[]),...(forKids?["Kids"]:[]),...(e.free?["Free"]:e.free===false?["Paid"]:[]),"Local"],
   emoji:family?"🎉":"📍",source:cfg.source,isFree:e.free===true||undefined,priceText:e.price||undefined,eventType:"event"} as EventRecord);
 }
 // The list page states the start; the event's own page states the rest — the end
 // of its time range and its price. Follow the cards' links for events still
 // missing either (Christmas Lights in the Acres, Dec 2026: the list showed only
 // "6:00 PM"; its page states "6:00 PM – 10:00 PM" and "$10 per vehicle").
 return enrichWebpageDetails(out,eventDetailLinks(html,cfg.url));
}
