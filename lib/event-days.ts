// The days of an event that runs more than one day (an exhibition, a fair, a festival
// with a first and a last date), and how to put the event on one picked day of its run
// for a calendar. Pure date math on the event's own start/end — shared by the event
// page (which lists the days in the Calendar button's picker), the calendar links
// (which add the one picked day) and the personal calendar feed (which serves each
// added day). No database, no React: safe on the server and in the browser.
import {localParts,zonedToUtc} from "./time";

export type RunDay={date:string;timeLabel:string;allDay:boolean};

const DAY_MS=86400e3;
const nextDate=(date:string)=>{const [y,m,d]=date.split("-").map(Number);return new Date(Date.UTC(y,m-1,d)+DAY_MS).toISOString().slice(0,10)};

/** Every date of a run from `from` through `to` (both "YYYY-MM-DD"), never starting
 *  before `today`: days already gone are not offered — someone who couldn't go
 *  yesterday picks a day still ahead of them. A run that is already over gives [].
 *  Capped so a year-round exhibit can't produce an endless picker. */
export function runDates(from:string,to:string,today:string,cap=200):string[]{
 if(to<today)return[];
 const out:string[]=[];let d=from<today?today:from;
 while(d<=to&&out.length<cap){out.push(d);d=nextDate(d)}
 return out;
}

const fmtT=(d:Date,tz:string,loc:string)=>new Intl.DateTimeFormat(loc,{timeZone:tz,hour:"numeric",minute:"2-digit"}).format(d);

/** The pickable days of an event. A single-day event gives its one day; a run gives
 *  every day from today through the last day, each carrying the day's times as the
 *  listing states them (its start time, and its end time as the closing time when the
 *  listing gives one). Closed days aren't in the listing's data, so a run's days are
 *  the days between its first and last dates — separate listings for other dates are
 *  merged in by the caller when it has them. */
export function occurrenceDays(ev:{start:Date;end:Date|null;tz:string},opts:{now?:Date;loc?:string}={}):RunDay[]{
 const tz=ev.tz,loc=opts.loc||"en-US",sp=localParts(ev.start,tz),startDate=sp.date;
 const allDay=sp.time==="00:00:00";
 const endDate=ev.end?localParts(ev.end,tz).date:startDate;
 let timeLabel="";
 if(!allDay){
  timeLabel=fmtT(ev.start,tz,loc);
  if(ev.end){const et=localParts(ev.end,tz).time;if(et!=="00:00:00")timeLabel+=` – ${fmtT(ev.end,tz,loc)}`}
 }
 if(endDate<=startDate)return[{date:startDate,timeLabel,allDay}];
 const today=localParts(opts.now||new Date(),tz).date;
 return runDates(startDate,endDate,today).map(date=>({date,timeLabel,allDay}));
}

/** The event moved onto one picked day of its run: the same local start time on that
 *  date, and the listing's closing time on that date when it has one. Null when the
 *  date is not one of the run's days, so a stray or hand-edited day falls back to the
 *  event as listed instead of inventing a date. */
export function shiftToDate(ev:{start:Date;end:Date|null;tz:string},date:string):{start:Date;end:Date|null;allDay:boolean}|null{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
 const tz=ev.tz,sp=localParts(ev.start,tz),startDate=sp.date;
 const endDate=ev.end?localParts(ev.end,tz).date:startDate;
 if(date<startDate||date>endDate)return null;
 if(sp.time==="00:00:00")return{start:zonedToUtc(date,"00:00:00",tz),end:null,allDay:true};
 const start=zonedToUtc(date,sp.time,tz);
 let end:Date|null=null;
 if(ev.end){const cand=zonedToUtc(date,localParts(ev.end,tz).time,tz);if(cand>start)end=cand}
 return{start,end,allDay:false};
}
