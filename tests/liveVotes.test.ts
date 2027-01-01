import {test} from "node:test";
import assert from "node:assert/strict";
import {verdictFor,publicVerdict,parseVoteInput,cleanVoteTags,topTags,voteWindow,lastTimeVerdict,lastTimeVerdictForIds,verdictWord,cardVerdict,foldCardVotes,LIVE_VOTE_MIN_PUBLIC} from "../lib/votes";
import {zonedToUtc} from "../lib/time";
import {POST} from "../app/api/me/vote/route";

// Live "worth it" verdicts (Pedro's design, Dec 31, 2026): people at an event say
// whether it's worth it, but only while it's on, and the score stays private until
// at least 3 people have weighed in — one unhappy visitor must never brand an event
// in public, and the counts must not leak below the line through any answer.

test("the public line is exactly 3 votes: 2 stay private, 3 show",()=>{
 assert.equal(LIVE_VOTE_MIN_PUBLIC,3);
 assert.equal(verdictFor(2,0).showPublic,false);
 assert.equal(verdictFor(1,1).showPublic,false);
 assert.equal(verdictFor(0,2).showPublic,false);
 assert.equal(verdictFor(3,0).showPublic,true);
 assert.equal(verdictFor(2,1).showPublic,true);
});

test("below the line the public verdict is null — the counts themselves are withheld",()=>{
 assert.equal(publicVerdict(0,0),null);
 assert.equal(publicVerdict(2,0),null);
 assert.equal(publicVerdict(1,1),null);
 assert.deepEqual(publicVerdict(3,0),{total:3,up:3,down:0,pct:100});
});

test("the percentage is the worth-it share, rounded",()=>{
 assert.deepEqual(verdictFor(8,2),{total:10,up:8,down:2,pct:80,showPublic:true});
 assert.equal(verdictFor(2,1).pct,67);
 assert.equal(verdictFor(1,2).pct,33);
 assert.equal(verdictFor(0,0).pct,0);
});

test("a vote is exactly +1 or -1; anything else is refused",()=>{
 assert.deepEqual(parseVoteInput(1,[]),{vote:1,tags:[]});
 assert.deepEqual(parseVoteInput(-1,[]),{vote:-1,tags:[]});
 assert.equal(parseVoteInput(0,[]),null);
 assert.equal(parseVoteInput(2,[]),null);
 assert.equal(parseVoteInput("1",[]),null);
 assert.equal(parseVoteInput(null,[]),null);
 assert.equal(parseVoteInput(undefined,[]),null);
});

test("tags keep only the offered words, once each",()=>{
 assert.deepEqual(cleanVoteTags(["packed","packed","boring"]),["packed","boring"]);
 assert.deepEqual(cleanVoteTags(["packed","spam","long-lines"]),["packed","long-lines"]);
 assert.deepEqual(cleanVoteTags("packed"),[]);
 assert.deepEqual(cleanVoteTags(null),[]);
 assert.deepEqual(cleanVoteTags([1,null,"kids-love-it"]),["kids-love-it"]);
 assert.deepEqual(parseVoteInput(1,["boring","bogus"]),{vote:1,tags:["boring"]});
});

test("top tags come out most-picked first, unknown words dropped",()=>{
 assert.deepEqual(topTags([{tag:"boring",n:1},{tag:"packed",n:5},{tag:"spam",n:9},{tag:"long-lines",n:3}]),["packed","long-lines"]);
 assert.deepEqual(topTags([{tag:"boring",n:2}]),["boring"]);
 assert.deepEqual(topTags([]),[]);
});

const TZ="America/New_York";
const start=zonedToUtc("2026-12-31","16:00:00",TZ),end=zonedToUtc("2026-12-31","23:00:00",TZ);
const rel=(base:Date,mins:number)=>new Date(base.getTime()+mins*60000);

test("the window opens half an hour before the start and closes an hour after the end",()=>{
 assert.equal(voteWindow({start,end,tz:TZ},rel(start,-31)).phase,"before");
 assert.equal(voteWindow({start,end,tz:TZ},rel(start,-30)).phase,"live");
 assert.equal(voteWindow({start,end,tz:TZ},rel(start,60)).phase,"live");
 assert.equal(voteWindow({start,end,tz:TZ},rel(end,60)).phase,"live");
 assert.equal(voteWindow({start,end,tz:TZ},rel(end,61)).phase,"after");
});

test("with no usable end the event reads as 4 hours, like Happening now",()=>{
 assert.equal(voteWindow({start,end:null,tz:TZ},rel(start,299)).phase,"live");
 assert.equal(voteWindow({start,end:null,tz:TZ},rel(start,301)).phase,"after");
 // An "end" a week later is the run's end, not tonight's: same 4-hour reading.
 const week=rel(start,7*24*60);
 assert.equal(voteWindow({start,end:week,tz:TZ},rel(start,301)).phase,"after");
});

test("an all-day listing can be voted on during its local day, not the next",()=>{
 const ad=zonedToUtc("2026-12-31","00:00:00",TZ);
 assert.equal(voteWindow({start:ad,end:null,tz:TZ},zonedToUtc("2026-12-31","09:00:00",TZ)).phase,"live");
 assert.equal(voteWindow({start:ad,end:null,tz:TZ},zonedToUtc("2026-12-31","23:30:00",TZ)).phase,"live");
 assert.equal(voteWindow({start:ad,end:null,tz:TZ},zonedToUtc("2027-01-01","02:00:00",TZ)).phase,"after");
 assert.equal(voteWindow({start:ad,end:null,tz:TZ},zonedToUtc("2026-12-30","12:00:00",TZ)).phase,"before");
});

test("last time: the most recent earlier edition that went public speaks for the family",()=>{
 const rows=[
  {event_id:1,event_date:"2026-12-25",up:8,down:2},
  {event_id:2,event_date:"2025-12-25",up:20,down:0},
  {event_id:3,event_date:"2026-12-20",up:1,down:1},
 ];
 assert.deepEqual(lastTimeVerdict(rows,99),{eventId:1,date:"2026-12-25",total:10,up:8,down:2,pct:80});
 // The current occurrence never counts as its own "last time".
 assert.deepEqual(lastTimeVerdict(rows,1),{eventId:2,date:"2025-12-25",total:20,up:20,down:0,pct:100});
 // An edition that stayed below the line (1–1) doesn't count, however recent.
 assert.equal(lastTimeVerdict([{event_id:3,event_date:"2026-12-20",up:1,down:1}],99),null);
 assert.equal(lastTimeVerdict([],99),null);
});

test("a vote without a session is refused before anything is stored",async()=>{
 const res=await POST({json:async()=>({id:"db-1",vote:1,tags:[]})} as any);
 assert.equal(res.status,401);
 const body=await res.json();
 assert.equal(body.ok,false);
});

test("the card's word follows the worth-it share: strong, leaning, against",()=>{
 assert.deepEqual(verdictWord(100),{emoji:"👍",label:"Worth it"});
 assert.deepEqual(verdictWord(70),{emoji:"👍",label:"Worth it"});
 assert.deepEqual(verdictWord(69),{emoji:"👍",label:"Mostly worth it"});
 assert.deepEqual(verdictWord(50),{emoji:"👍",label:"Mostly worth it"});
 assert.deepEqual(verdictWord(49),{emoji:"👎",label:"Mostly not worth it"});
 assert.deepEqual(verdictWord(30),{emoji:"👎",label:"Mostly not worth it"});
 assert.deepEqual(verdictWord(29),{emoji:"👎",label:"Not worth it"});
 assert.deepEqual(verdictWord(0),{emoji:"👎",label:"Not worth it"});
});

test("a card shows its own public verdict with the top tags, and nothing below the line",()=>{
 const base={tagCounts:[{tag:"packed",n:4},{tag:"long-lines",n:2},{tag:"boring",n:1}],pastEditions:[] as {event_id:number;event_date:string;up:number;down:number}[],ownIds:new Set([7]),beforeDate:"2027-01-01"};
 assert.deepEqual(cardVerdict({...base,ownUp:1,ownDown:3}),{pct:25,total:4,up:1,down:3,tags:["packed","long-lines"],lastTime:false});
 // 2 votes: no verdict — and the tags stay on the server with the counts.
 assert.equal(cardVerdict({...base,ownUp:2,ownDown:0}),null);
 assert.equal(cardVerdict({...base,ownUp:0,ownDown:0}),null);
});

test("a card with no verdict of its own falls back to the series' last public edition",()=>{
 const past=[{event_id:3,event_date:"2026-12-25",up:8,down:2},{event_id:4,event_date:"2026-12-20",up:1,down:1}];
 const cv=cardVerdict({ownUp:1,ownDown:0,tagCounts:[{tag:"packed",n:1}],pastEditions:past,ownIds:new Set([7]),beforeDate:"2027-01-01"});
 // The last-time line carries no tags, exactly like the event page.
 assert.deepEqual(cv,{pct:80,total:10,up:8,down:2,tags:[],lastTime:true});
 // An edition on or after the card's own date is not "last time" yet.
 assert.equal(cardVerdict({ownUp:0,ownDown:0,tagCounts:[],pastEditions:[{event_id:3,event_date:"2027-01-01",up:8,down:2}],ownIds:new Set([7]),beforeDate:"2027-01-01"}),null);
 // The card's own listings never speak as their own "last time", however many copies were merged into it.
 assert.equal(cardVerdict({ownUp:0,ownDown:0,tagCounts:[],pastEditions:[{event_id:7,event_date:"2026-12-25",up:8,down:2}],ownIds:new Set([7,8]),beforeDate:"2027-01-01"}),null);
 // Its own public verdict beats the last-time line.
 const own=cardVerdict({ownUp:3,ownDown:0,tagCounts:[],pastEditions:past,ownIds:new Set([7]),beforeDate:"2027-01-01"});
 assert.equal(own?.lastTime,false);
});

test("last time by ids: every merged copy is excluded, not just one",()=>{
 const rows=[{event_id:7,event_date:"2026-12-25",up:9,down:1},{event_id:3,event_date:"2026-12-20",up:5,down:5}];
 assert.deepEqual(lastTimeVerdictForIds(rows,new Set([7,8])),{eventId:3,date:"2026-12-20",total:10,up:5,down:5,pct:50});
 assert.equal(lastTimeVerdictForIds(rows,new Set([7,3])),null);
 // The single-id reading the event page uses is the same function underneath.
 assert.deepEqual(lastTimeVerdict(rows,7),lastTimeVerdictForIds(rows,new Set([7])));
});

test("a card counts each person once, however many of its listings they voted on",()=>{
 // One person voted on three copies of the same event: still one person —
 // three copies must never fake the 3-person public line.
 const one=[{user_id:1,vote:1,tags:["packed"]},{user_id:1,vote:1,tags:["packed"]},{user_id:1,vote:1,tags:["packed"]}];
 assert.deepEqual(foldCardVotes(one),{up:1,down:0,tagCounts:[{tag:"packed",n:1}]});
 assert.equal(cardVerdict({ownUp:foldCardVotes(one).up,ownDown:0,tagCounts:[],pastEditions:[],ownIds:new Set([7]),beforeDate:"2027-01-01"}),null);
 // Their latest vote wins, with its tags: a change of mind on a later copy
 // replaces the earlier vote instead of adding to it (rows arrive in
 // updated_at order).
 const changed=[{user_id:1,vote:1,tags:["packed"]},{user_id:1,vote:-1,tags:["boring"]}];
 assert.deepEqual(foldCardVotes(changed),{up:0,down:1,tagCounts:[{tag:"boring",n:1}]});
 // Different people still add up — and three of them make a public verdict.
 const three=[{user_id:1,vote:-1,tags:[]},{user_id:2,vote:-1,tags:["long-lines"]},{user_id:3,vote:1,tags:["long-lines"]}];
 const f=foldCardVotes(three);
 assert.deepEqual(f,{up:1,down:2,tagCounts:[{tag:"long-lines",n:2}]});
 assert.equal(cardVerdict({ownUp:f.up,ownDown:f.down,tagCounts:f.tagCounts,pastEditions:[],ownIds:new Set([7]),beforeDate:"2027-01-01"})?.total,3);
});
