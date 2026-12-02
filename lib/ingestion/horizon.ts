import {CITY_SOURCE} from "../facets";

/** How far ahead a source is read. Most sources: the run's window (30 days). City and county calendars post their
 *  season months ahead — Weston's printed events guide covers November through January at once, and those January
 *  events were already on the city's calendar — so they're read 90 days ahead, as are college calendars that come
 *  as a single file (no extra requests). Instagram stays at the run's window (posts come in as they're published). */
export function sourceEnd(s:{name:string;platform?:string},endDate:string):string{
 const wide=s.platform==="cascade"||(s.platform!=="instagram"&&CITY_SOURCE(s.name));
 if(!wide)return endDate;
 const d=new Date(endDate+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+60);return d.toISOString().slice(0,10);
}
