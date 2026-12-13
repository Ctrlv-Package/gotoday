// Shared enrichment contract for source-website feeds (Tribe calendars, CivicPlus ICS,
// CityPlace Doral's JSON API — same contract as the Weekend Broward calendar feed).
// The website feed ADDS data to flyer-sourced Instagram events; it never overwrites a
// flyer-sourced field with an empty one, never deletes an event the feed misses, and a
// feed that can't be read leaves the flyer data standing (the caller catches the throw).
import {slug,priceFromText} from "../ingestion/utils";
import type {EventRecord} from "../ingestion/types";

/** A feed event, normalized to what enrichment needs. endDate is the local end date for
 *  multi-day spans (Doral); single-day feeds leave it unset, meaning endDate === date. */
export type FeedEvent={title:string;date:string;endDate?:string;time:string;endTime?:string;venue:string;address?:string;desc?:string;url?:string;image?:string;priceText?:string;isFree?:boolean;tags?:string[]};

/** Words that don't identify an event: stopwords, "free" (a cost word), "live" and venue
 *  words ("amp"). Two events sharing only those haven't matched — the distinctive words decide. */
const STOP=new Set(["the","a","an","at","in","on","of","for","and","with","to","from","by","free","live","event","events","amp"]);
const titleWords=(t:string)=>new Set(slug(t||"").split("-").filter(w=>w.length>2&&!STOP.has(w)));

/** Same event, by title: identical, one containing the other ("Tot Time" in
 *  "Tot Time: Lucky Little Leprechauns"), or two distinctive words shared
 *  ("Holiday Carnival" in "Holiday Carnival Event"). */
export function titlesMatch(a:string,b:string):boolean{
 const x=slug(a||""),y=slug(b||"");
 if(!x||!y)return false;
 if(x===y||x.includes(y)||y.includes(x))return true;
 const wx=titleWords(a),wy=titleWords(b);let hit=0;
 for(const w of wx)if(wy.has(w))hit++;
 return hit>=2;
}

/** Same local date — or, for a multi-day span, a flyer date inside the span. */
function dateMatches(f:FeedEvent,e:EventRecord):boolean{
 return f.date===e.date||(!!f.endDate&&e.date>=f.date&&e.date<=f.endDate);
}

/** Same local date, same event. Prefer a start-time match when several feed events share
 *  a title + date (a band playing two sets, a class repeated in one day). */
export function matchFeedEvent(feed:FeedEvent[],e:EventRecord):FeedEvent|undefined{
 const cands=feed.filter(f=>dateMatches(f,e)&&titlesMatch(f.title,e.title));
 if(!cands.length)return undefined;
 if(cands.length===1)return cands[0];
 return cands.find(f=>f.time===e.time)||cands[0];
}

/** "Venue Name, 5981 S University Dr, Davie, FL 33328" -> "5981 S University Dr, Davie, FL 33328".
 *  A bare venue name (no street number) yields nothing. */
export function streetAddress(raw?:string):string|undefined{
 const a=(raw||"").trim();if(!a||!/\d/.test(a))return undefined;
 let s=a.replace(/,\s*(USA|US|United States)\s*$/i,"").trim();
 const comma=s.indexOf(",");
 if(comma>0){const head=s.slice(0,comma).trim();if(!/^\d/.test(head))s=s.slice(comma+1).trim()}
 s=s.replace(/,\s*Florida\s*,/i,", FL,").replace(/,\s*Florida\s*$/i,", FL");
 return /\d/.test(s)?s:undefined;
}

const hasTag=(e:EventRecord,t:string)=>(e.tags||[]).some(x=>x.toLowerCase()===t.toLowerCase());
const dropTag=(e:EventRecord,t:string)=>{e.tags=(e.tags||[]).filter(x=>x.toLowerCase()!==t.toLowerCase())};
const addTag=(e:EventRecord,t:string)=>{if(!hasTag(e,t))e.tags=[...(e.tags||[]),t]};
/** priceFromText reads short "$… who" segments; a feed description runs several prices into one
 *  long sentence ("$55 for Members $60 for Future Members (… two drink tickets)"), and the
 *  "drink" in the inclusion note then vetoes the whole segment. Give each price its own line. */
const priceInDesc=(desc:string)=>priceFromText(desc.replace(/\s*(\$\s*\d)/g,"\n$1"));
/** The flyer's own description is only a fallback ("Posted by @…") or too thin to say anything. */
const thinDesc=(e:EventRecord)=>{const d=(e.desc||"").trim();return !d||/^Posted by @/i.test(d)||d.length<40};

export type FeedEnrichment={matched:number;unmatched:string[];freed:number;priced:number;feedEvents:number};

/** Enrich flyer-read events in place from a website feed; returns what changed, for the ingest log.
 *  The feed only ever ADDS: a missing end time (same-day only — a multi-day span never sets one),
 *  a missing street address, a real description for a thin one, a picture when the flyer had none,
 *  and the official event page in place of the Instagram permalink.
 *  Cost (costFromFeed: Tribe feeds, whose descriptions state prices): a $ amount in the feed
 *  description becomes the price (Paid); "free admission/entry/event" in it marks the event free.
 *  Neither fires against an explicit call the flyer reader already made (a stated price, a Free
 *  mark, a Paid tag) — the feed settles the unknown, it doesn't overturn the known. */
export function enrichFlyerEvents(events:EventRecord[],feed:FeedEvent[],opts:{costFromFeed?:boolean}={}):FeedEnrichment{
 let matched=0,freed=0,priced=0;const unmatched:string[]=[];
 for(const e of events){
  const f=matchFeedEvent(feed,e);
  if(f){matched++;
   if(!e.endTime&&f.endTime&&(!f.endDate||f.endDate===e.date)&&e.time&&f.endTime>e.time)e.endTime=f.endTime;
   if(!e.address){const a=streetAddress(f.address);if(a)e.address=a}
   if(thinDesc(e)&&f.desc)e.desc=f.desc.slice(0,1000);
   if(!e.image&&f.image)e.image=f.image;
   if(f.url&&/^https?:\/\/(www\.)?instagram\.com\//i.test(e.url||""))e.url=f.url;
   if(opts.costFromFeed&&f.desc){
    const p=!e.priceText&&e.isFree!==true?priceInDesc(f.desc):undefined;
    if(p){e.priceText=p;priced++;dropTag(e,"Free");addTag(e,"Paid");e.isFree=undefined}
    else if(!e.priceText&&e.isFree!==true&&!hasTag(e,"Paid")&&/\bfree (admission|entry|event)\b/i.test(f.desc)){
     e.isFree=true;freed++;dropTag(e,"Paid");addTag(e,"Free");
    }
   }
  }else unmatched.push(`${e.title} (${e.date})`);
 }
 return{matched,unmatched,freed,priced,feedEvents:feed.length};
}
