// Live "worth it" verdicts (Pedro's design, Dec 31, 2026): while an event is on, people
// who are there say whether it's worth it — one tap, 👍 or 👎, plus an optional tag
// (packed, long lines, kids love it, boring). The verdict is a *live* signal, separate
// from "Loved it" (lib/love.ts): loves are an all-time, one-way tap counted per family
// toward the "Worth going" tag, while a vote is about this one occurrence, only counts
// inside the event's live window, and has a "not worth it" side. Votes live in
// event_votes (lib/schema.ts), one row per user per occurrence.
import {localParts,zonedToUtc} from "./time";

/** A verdict stays private until this many people have weighed in: one person alone
 *  (or two) never brands an event in public. Enforced server-side — below the line the
 *  counts are never sent to the page at all (publicVerdict returns null). */
export const LIVE_VOTE_MIN_PUBLIC=3;

export const VOTE_TAGS=[
 {key:"packed",label:"Packed"},
 {key:"long-lines",label:"Long lines"},
 {key:"kids-love-it",label:"Kids love it"},
 {key:"boring",label:"Boring"},
] as const;
const TAG_LABELS=new Map<string,string>(VOTE_TAGS.map((t):[string,string]=>[t.key,t.label]));

/** Keep only the offered tags, once each. Anything else a client sends is dropped. */
export function cleanVoteTags(input:unknown):string[]{
 if(!Array.isArray(input))return[];
 const out:string[]=[];
 for(const x of input){const k=String(x||"");if(TAG_LABELS.has(k)&&!out.includes(k))out.push(k)}
 return out.slice(0,VOTE_TAGS.length);
}

/** What a vote POST may carry: vote is exactly 1 (worth it) or -1 (not worth it). */
export function parseVoteInput(vote:unknown,tags:unknown):{vote:1|-1;tags:string[]}|null{
 if(vote!==1&&vote!==-1)return null;
 return{vote:vote as 1|-1,tags:cleanVoteTags(tags)};
}

export type Verdict={total:number;up:number;down:number;pct:number;showPublic:boolean};

/** The full count, for the site's own bookkeeping. */
export function verdictFor(up:number,down:number):Verdict{
 const total=up+down;
 return{total,up,down,pct:total?Math.round(100*up/total):0,showPublic:total>=LIVE_VOTE_MIN_PUBLIC};
}

/** The public shape of a verdict: the counts themselves, or null while fewer than
 *  LIVE_VOTE_MIN_PUBLIC people have voted — so a page (or an API answer) built from
 *  this can never leak a 1–0 or 2–1 score. */
export function publicVerdict(up:number,down:number):{total:number;up:number;down:number;pct:number}|null{
 const v=verdictFor(up,down);
 return v.showPublic?{total:v.total,up:v.up,down:v.down,pct:v.pct}:null;
}

/** The tags voters picked most (at most `limit`), as tag keys — the display turns
 *  them into labels in the reader's language. */
export function topTags(counts:{tag:string;n:number}[],limit=2):string[]{
 return [...counts].filter(c=>TAG_LABELS.has(c.tag)).sort((a,b)=>b.n-a.n).slice(0,limit).map(c=>c.tag);
}

// The live window. An event can be voted on from half an hour before it starts until
// an hour after it ends, so the first arrivals and the last opinions both count.
// The effective end follows the same reading as the site's "Happening now"
// (lib/event-detail.ts isHappeningNow): a stated end only counts when it makes a
// plausible span (up to 12 hours); with no usable end the event is read as 4 hours.
// All-day listings have no start time to compare: their window is their local day
// (the run's last day, for a listing that spans days), plus the same hour after.
const OPEN_EARLY_MS=30*60e3,CLOSE_LATE_MS=60*60e3,MAX_SPAN_MS=12*3600e3,NO_END_SPAN_MS=4*3600e3;
export type VotePhase="before"|"live"|"after";
export function voteWindow(e:{start:Date;end:Date|null;tz:string},now:Date):{phase:VotePhase;opensAt:Date;closesAt:Date}{
 let opensAt:number,closesAt:number;
 if(localParts(e.start,e.tz).time==="00:00:00"){
  const firstDay=localParts(e.start,e.tz).date;
  const lastDay=e.end&&e.end>e.start?localParts(e.end,e.tz).date:firstDay;
  opensAt=zonedToUtc(firstDay,"00:00:00",e.tz).getTime();
  closesAt=zonedToUtc(lastDay,"23:59:59",e.tz).getTime()+CLOSE_LATE_MS;
 }else{
  opensAt=e.start.getTime()-OPEN_EARLY_MS;
  const span=e.end?e.end.getTime()-e.start.getTime():0;
  const endAt=span>0&&span<=MAX_SPAN_MS?e.end!.getTime():e.start.getTime()+NO_END_SPAN_MS;
  closesAt=endAt+CLOSE_LATE_MS;
 }
 const t=now.getTime();
 return{phase:t<opensAt?"before":t>closesAt?"after":"live",opensAt:new Date(opensAt),closesAt:new Date(closesAt)};
}

export type EditionVerdict={eventId:number;date:string;total:number;up:number;down:number;pct:number};

/** "Last time": the most recent earlier edition of a series whose own verdict went
 *  public. Rows are one past occurrence's grouped votes (event_date is that
 *  occurrence's local date, stored on the vote row so the verdict survives the
 *  listing's retention cleanup, like event_love). Editions that never reached the
 *  public line don't speak for the family. */
export function lastTimeVerdict(rows:{event_id:number;event_date:string;up:number;down:number}[],excludeEventId:number):EditionVerdict|null{
 let best:EditionVerdict|null=null;
 for(const r of rows){
  if(r.event_id===excludeEventId)continue;
  const v=verdictFor(r.up,r.down);
  if(!v.showPublic)continue;
  if(!best||r.event_date>best.date)best={eventId:r.event_id,date:r.event_date,total:v.total,up:v.up,down:v.down,pct:v.pct};
 }
 return best;
}
