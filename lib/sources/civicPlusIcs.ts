// City of Palm Beach Gardens and City of South Miami publish CivicPlus calendars. Their ICS
// feeds (Special Events, catID=23) carry what the Instagram flyer never states: end times and
// venue street addresses on every row. The feed's DESCRIPTION is only the event-page URL, and
// it carries no price — so this adapter enriches end time + address only, never cost.
// (The cities' full calendars are already ingested by the CivicPlus RSS adapter; this is the
// enrichment of the Instagram copies, which is where the flyer-only gaps live.)
// Feed shape, verified Dec 12, 2026: DTSTART/DTEND with TZID=America/New_York (correct labels),
// LOCATION as "Venue Name - 4404 Burns Road Palm Beach Gardens FL 33410" (venue, street,
// town, state, ZIP, no commas), DESCRIPTION the event page URL. Two RRULE rows per feed are
// skipped by the shared parser (it uses the feed's own expanded dates when present).
import {fetchRetry} from "../http";
import {parseIcsText} from "./generic";
import type {GenericCfg} from "./generic";
import type {EventRecord} from "../ingestion/types";
import type {FeedEvent} from "./feedEnrich";
import {stripHtml} from "../ingestion/utils";

export const PALM_BEACH_GARDENS_USERNAME="cityofpbg";
export const SOUTH_MIAMI_USERNAME="somiamigov";
export const PBG_ICS_URL="https://www.pbgfl.gov/common/modules/iCalendar/iCalendar.aspx?catID=23&feed=calendar";
export const SOMI_ICS_URL="https://www.somifl.gov/common/modules/iCalendar/iCalendar.aspx?catID=23&feed=calendar";
const TZ="America/New_York";
const UA={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"};

const PBG_CFG:GenericCfg={url:PBG_ICS_URL,source:"City of Palm Beach Gardens · Instagram",idPrefix:"pbg-ics",city:"Palm Beach Gardens, FL",venue:"City of Palm Beach Gardens",tz:TZ,page:"https://www.pbgfl.gov/calendar.aspx"};
const SOMI_CFG:GenericCfg={url:SOMI_ICS_URL,source:"City of South Miami · Instagram",idPrefix:"somi-ics",city:"South Miami, FL",venue:"City of South Miami",tz:TZ,page:"https://www.somifl.gov/calendar.aspx"};

/** "Venue Name - 4404 Burns Road Palm Beach Gardens FL 33410" (or a bare " - 10500 North
 *  Military Trail Palm Beach Gardens FL 33410") -> {venue, "4404 Burns Road, Palm Beach
 *  Gardens, FL 33410"}. The town name anchors the split: a street ("Burns Road") and a
 *  town ("Palm Beach Gardens") can't be told apart by shape alone, so the known town is
 *  matched literally; an event in another town yields its venue name and no address. */
export function parseCivicPlusLocation(raw:string,city:string):{venue:string;address?:string}{
 const s=stripHtml(raw||"").replace(/\s+/g," ").trim().replace(/^-\s*/,"");
 if(!s)return{venue:""};
 const esc=city.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
 const m=s.match(new RegExp(`^(.*?)\\s+${esc}\\s+([A-Z]{2})\\s+(\\d{5})(?:-\\d{4})?\\s*$`,"i"));
 if(!m)return{venue:s.slice(0,120)};
 const head=m[1],st=m[2].toUpperCase(),zip=m[3];
 const di=head.search(/\d/);
 if(di<0)return{venue:head.slice(0,120)};
 const venue=head.slice(0,di).replace(/[\s,–-]+$/,"").trim();
 const street=head.slice(di).trim();
 if(!street)return{venue:head.slice(0,120)};
 return{venue:(venue||street).slice(0,120),address:`${street}, ${city}, ${st} ${zip}`};
}

export function civicPlusRecordsToFeed(records:EventRecord[],city:string):FeedEvent[]{
 return records.map(r=>{
  const {venue,address}=parseCivicPlusLocation(r.address||"",city);
  const page=(r.desc||"").trim();
  const isUrl=/^https?:\/\//.test(page);
  return{title:r.title,date:r.date,time:r.time,endTime:r.endTime,venue:venue||r.venue,address,
   // DESCRIPTION is usually only the event-page URL (kept as the link); a few rows carry
   // real prose instead, which is kept as the description.
   url:isUrl?page:undefined,desc:!isUrl&&page.length>40?page.slice(0,1000):undefined,image:r.image};
 });
}

async function fetchCivicPlusIcsFeed(url:string,cfg:GenericCfg,city:string,startDate:string,endDate:string):Promise<FeedEvent[]>{
 const r=await fetchRetry(url,{headers:{...UA,Accept:"text/calendar,*/*"},cache:"no-store"},2,60000);
 if(!r.ok)throw new Error(`HTTP ${r.status} from ${new URL(url).host}`);
 return civicPlusRecordsToFeed(parseIcsText(await r.text(),cfg,startDate,endDate),city);
}

export async function fetchPalmBeachGardensFeed(startDate:string,endDate:string):Promise<FeedEvent[]>{
 return fetchCivicPlusIcsFeed(PBG_ICS_URL,PBG_CFG,"Palm Beach Gardens",startDate,endDate);
}

export async function fetchSouthMiamiFeed(startDate:string,endDate:string):Promise<FeedEvent[]>{
 return fetchCivicPlusIcsFeed(SOMI_ICS_URL,SOMI_CFG,"South Miami",startDate,endDate);
}
