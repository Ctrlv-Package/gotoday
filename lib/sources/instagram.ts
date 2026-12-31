import {captionTitle,captionPlace} from "./captionRead";
import type {EventRecord} from "../ingestion/types";
import {db} from "../db";
import {ensureSchema} from "../schema";
import {fetchRetry} from "../http";
import {slug} from "../ingestion/utils";
import {lookupDetails,thinSummary,type Details} from "./eventDetails";
import {freeLookup,captionSites} from "./freeDetails";
import {keepImages} from "../images";
import {isGenericPicture} from "../pictures";
import {paidReadAllowed} from "../readerCounts";
import {resolveCost} from "../facets";
import {priceFromText} from "../ingestion/utils";
import {enrichFlyerEvents} from "./feedEnrich";
import type {FeedEvent} from "./feedEnrich";
import {fetchBonnetHouseFeed,fetchCmonFeed,BONNET_HOUSE_USERNAME,CMON_USERNAME} from "./tribeEnrich";
import {fetchPalmBeachGardensFeed,fetchSouthMiamiFeed,PALM_BEACH_GARDENS_USERNAME,SOUTH_MIAMI_USERNAME} from "./civicPlusIcs";
import {fetchCityPlaceDoralFeed,CITYPLACE_DORAL_USERNAME} from "./cityPlaceDoral";
import {fetchWeekendBrowardFeed,enrichWeekendBrowardEvents,WEEKEND_BROWARD_USERNAME} from "./weekendBroward";

// Venue Instagram accounts (town centers, markets, breweries...) announce events that never reach a
// city calendar. Read them through Instagram's official Business Discovery API:
//   GET graph.facebook.com/<ver>/<IG_USER_ID>?fields=business_discovery.username(<venue>){media{...}}
// IG_USER_ID is GoToday's own Instagram professional account; IG_ACCESS_TOKEN its long-lived token.
// Each new post is read once (caption + flyer image) by Claude, which returns the events it announces;
// results are cached in social_posts so reruns cost nothing. Without ANTHROPIC_API_KEY, captions only.

export type InstagramConfig={username:string;source:string;idPrefix:string;city:string;venue:string;address?:string;tz?:string;maxAgeDays?:number};
type Extracted={slide?:number;place?:string;town?:string;title:string;date:string;start?:string;end?:string;summary?:string;goodToKnow?:string;price?:string;free?:boolean;kids?:boolean;forKids?:boolean;cancelled?:boolean;link?:string;rsvp?:{name?:string;phone?:string;email?:string;by?:string};
/** allDay: the post/flyer explicitly says the event runs all day (no hours because it is open all day).
 *  coverShowsEvent: for a VIDEO post, the cover frame shows the event itself (the performers, the
 *  market, the venue) rather than a person talking to the camera. Both are the model's own call,
 *  made from the image it was sent — never guessed by the code. */
allDay?:boolean;coverShowsEvent?:boolean};
type Post={id:string;like_count?:number;comments_count?:number;caption?:string;media_type:string;media_url?:string;thumbnail_url?:string;permalink:string;timestamp:string;children?:{data:{media_url?:string;media_type:string}[]}};
export type ReaderPost=Post;

const GRAPH="https://graph.facebook.com/v26.0";
const MODEL=process.env.EVENT_EXTRACT_MODEL||"claude-haiku-5-5";

/** Long-lived Meta user tokens last 60 days. Keep the newest one in the database and swap it for a fresh one
 *  when fewer than 20 days remain (needs FB_APP_ID + FB_APP_SECRET); IG_ACCESS_TOKEN in Vercel is the starting token. */
let tokenCache:{token:string;checked:number}|null=null;
async function accessToken():Promise<string|undefined>{
 const envToken=process.env.IG_ACCESS_TOKEN;if(!envToken)return undefined;
 if(tokenCache&&Date.now()-tokenCache.checked<6*3600e3)return tokenCache.token;
 await ensureSchema();
 const {rows}=await db.query("select value,expires_at,seed from app_tokens where name='instagram'");
 let token=envToken,expires:number|undefined;
 // A new IG_ACCESS_TOKEN pasted into Vercel replaces the stored one.
 if(rows[0]&&rows[0].seed===envToken.slice(-16)){token=rows[0].value;expires=rows[0].expires_at?new Date(rows[0].expires_at).getTime():undefined}
 const id=process.env.FB_APP_ID,secret=process.env.FB_APP_SECRET;
 if(id&&secret&&(!expires||expires-Date.now()<20*86400e3)){
  try{
   const r=await fetchRetry(`${GRAPH}/oauth/access_token?grant_type=fb_exchange_token&client_id=${id}&client_secret=${encodeURIComponent(secret)}&fb_exchange_token=${encodeURIComponent(token)}`,{cache:"no-store"});
   const d:any=await r.json().catch(()=>({}));
   if(r.ok&&d.access_token){token=d.access_token;expires=Date.now()+(Number(d.expires_in)||60*86400)*1000;
    await db.query(`insert into app_tokens(name,value,expires_at,seed,updated_at) values('instagram',$1,$2,$3,now()) on conflict(name) do update set value=excluded.value,expires_at=excluded.expires_at,seed=excluded.seed,updated_at=now()`,[token,new Date(expires),envToken.slice(-16)])}
   else console.log(`instagram token refresh failed: ${d?.error?.message||r.status}`);
  }catch(e:any){console.log(`instagram token refresh failed: ${e?.message||e}`)}
 }
 tokenCache={token,checked:Date.now()};
 return token;
}

class AccountMissing extends Error{}

/** Meta meters this app's Graph calls per hour (the x-app-usage header on every reply). The newest reading is
 *  kept in the database so every runner (Vercel and the GitHub job run this same code) can see it: when a recent
 *  reading says the bucket is nearly full, loadPosts defers BEFORE spending another call. The source is then
 *  recorded as a rate-limit skip and retried on a later run, instead of a whole burst being refused at once. */
async function recordAppUsage(usage:number){if(!(usage>0))return;try{await db.query(`insert into meta_app_usage(id,usage,at) values(1,$1,now()) on conflict(id) do update set usage=excluded.usage,at=excluded.at`,[usage])}catch{}}
async function recentAppUsage():Promise<{usage:number;ageMin:number}|null>{try{const {rows}=await db.query("select usage,extract(epoch from now()-at)/60 as age_min from meta_app_usage where id=1");if(!rows[0])return null;return{usage:Number(rows[0].usage),ageMin:Number(rows[0].age_min)}}catch{return null}}

async function loadPosts(username:string):Promise<{posts:Post[];website:string}>{
 const token=await accessToken(),me=process.env.IG_USER_ID;
 if(!token||!me)throw new Error("Instagram not connected yet (set IG_USER_ID and IG_ACCESS_TOKEN in Vercel)");
 // Pace ourselves: a recent reading near the hourly cap means this call would likely be refused anyway.
 const gate=await recentAppUsage();
 if(gate&&gate.usage>=85&&gate.ageMin<50)throw new Error(`Instagram rate limit: app usage at ${gate.usage}% of the hourly limit (recorded ${Math.max(1,Math.round(gate.ageMin))} min ago) — deferred without calling Meta, will retry next run`);
 const fields=`business_discovery.username(${username}){website,media.limit(15){id,like_count,comments_count,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{media_url,media_type}}}`;
 const r=await fetchRetry(`${GRAPH}/${me}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(token)}`,{cache:"no-store"});
 const d:any=await r.json().catch(()=>({}));
 // Meta allows only so many calls per hour. When we hit it, say so plainly; the source is skipped (not failed)
 // and picked up on the next run. Also stop early when Meta reports we're nearly at the limit.
 const usage=(()=>{try{const u=JSON.parse(r.headers.get("x-app-usage")||"{}");return Math.max(u.call_count||0,u.total_time||0,u.total_cputime||0)}catch{return 0}})();
 await recordAppUsage(usage);
 if([4,17,32,613].includes(d?.error?.code)||/request limit reached|rate limit/i.test(d?.error?.message||""))throw new Error(`Instagram rate limit: ${d?.error?.message||"too many requests"} — will retry next run`);
 if(r.ok&&usage>=95)console.log(`instagram app usage at ${usage}% of the hourly limit`);
 if(!r.ok){if(d?.error?.code===190)tokenCache=null;
  if(/cannot be found|does not exist|invalid user id|not.*business/i.test(d?.error?.message||"")||d?.error?.error_subcode===2207013)throw new AccountMissing(`@${username} isn't a public business/creator account on Instagram (or the handle changed)`);throw new Error(`Instagram API: ${d?.error?.message||`HTTP ${r.status}`}${d?.error?.code===190?" — the Instagram key expired; generate a new one and update IG_ACCESS_TOKEN in Vercel":""}`)}
 return{posts:d?.business_discovery?.media?.data||[],website:d?.business_discovery?.website||""};
}

const slides=(p:Post)=>(p.children?.data||[]).filter(c=>c.media_type==="IMAGE"&&c.media_url).map(c=>c.media_url!);
const imageOf=(p:Post)=>p.media_type==="VIDEO"?p.thumbnail_url:p.media_type==="CAROUSEL_ALBUM"?(p.children?.data.find(c=>c.media_type==="IMAGE")?.media_url||p.media_url):p.media_url;

export type PictureChoice={url?:string;borrowed:boolean};
/** Which picture an event gets, as a pure choice (tested directly). The event's own slide first;
 *  then, for a video, a flyer the account posted for the same day and subject — and with none,
 *  the video's own cover frame, but only when the reader says the frame shows the event
 *  (coverShowsEvent): a talking-head frame is never the event's picture. A round-up's one cover
 *  is never stamped on its many events (the `many` rule): those get no picture here and the card
 *  falls back to a matching library photo. A borrowed picture is marked so the quarantine gate
 *  can hold it (autoFix strips it before save); the frame is the post's own picture, so it is
 *  not borrowed and survives. */
export function pictureForEvent(
 e:{post:Post;slide?:number;coverShowsEvent?:boolean;cancelled?:boolean},
 ctx:{eventsInPost:number;slideEvents:number;isRoundupAccount:boolean;flyerFor:(e:{post:Post;slide?:number;coverShowsEvent?:boolean;cancelled?:boolean})=>string|undefined}
):PictureChoice{
 // A post announcing a cancellation or a change ("CANCELED this Sunday — see you Nov 8") shows that notice on its
 // flyer: never the picture of the event it points to. The card gets its own photo instead.
 if(/\b(cancel+ed|canceling|postponed|rain ?out|called off)\b/i.test(String(e.post.caption||""))&&!e.cancelled)return{url:undefined,borrowed:false};
 const many=ctx.eventsInPost>=3||(ctx.isRoundupAccount&&ctx.eventsInPost>=2);
 const own=e.slide&&e.post.media_type==="CAROUSEL_ALBUM"&&ctx.slideEvents===1&&!(many&&e.slide===1)?slides(e.post)[e.slide-1]:undefined;
 if(own)return{url:own,borrowed:false};
 if(e.post.media_type==="VIDEO"){
  const borrowed=ctx.flyerFor(e);
  if(borrowed)return{url:borrowed,borrowed:true};
  if(!many&&e.coverShowsEvent===true)return{url:imageOf(e.post),borrowed:false};
  return{url:undefined,borrowed:false};
 }
 return{url:many?undefined:imageOf(e.post),borrowed:false};
}

const PROMPT=(p:Post,venue:string,city:string)=>(p.media_type==="TEXT"?`This is the text of a web page from ${venue} (${city}): ${p.permalink}. Today is ${p.timestamp.slice(0,10)}.
Page text:
"""${(p.caption||"").slice(0,6000)}"""

List the dated, public, in-person events this page announces in or near ${city} that happen today or later (the page may also hold menus, sponsors and other text — ignore those). Treat "post" and "caption" below as this page.`:`This Instagram post is from ${venue} (${city}). It was posted on ${p.timestamp.slice(0,10)}.
Caption:
"""${(p.caption||"").slice(0,3000)}"""

List the dated, public, in-person events this post announces in or near ${city}, using the caption AND the image (flyers often hold the date, time and place).`)+`
Rules:
- Only events with a specific calendar date. Resolve weekday/month-only dates relative to the posting date (never earlier than it).
- Recurring series: list each date it states, up to 8.
- A multi-day event (a festival, fair or carnival running Nov 5–8): list EACH day as its own entry with the same title and that day's hours, so it shows on every day it's open.
- ONE event with a schedule: when the post promotes a single named event (an ArtWalk, festival, fair, block party, open house, celebration) and lists the activities or times that happen as part of it ("6 p.m. guided mural tour, 9 p.m. magic show, then live music on the main stage"), list ONE event: the main event's name as the title (e.g. "Downtown Hollywood ArtWalk"), the earliest start and the latest end, the area or venue where it's held, and the schedule in "summary" (e.g. "5 PM champagne welcome at the Art & Culture Center; 6 PM guided mural tour; 7 PM art walk tour; 9 PM magic show at Twisted Roots; live music on the main stage."). Do NOT split its parts into separate events. Only list separate events when they really are separate (different days, different organizers, or unrelated to each other).
- A list on the flyer is content, not decoration: when the post states an itemized list or other structured content (a day-by-day list, a schedule of items, a price list — e.g. an Advent calendar listing one food item per day), transcribe the list into "summary" verbatim in compact "item; item; …" form (e.g. "December 1 – box of cereal; December 2 – peanut butter; …"), appended after the prose sentences. Never summarize a list away into "participants added an item each day" — the list itself is what readers need. (Advent Calendar Food Drive, Dec 2026: the flyer listed all 24 days and the listing showed none of them.)
- Round-up posts (a list or calendar of many different events): list every event in it, each with its own place. Keep "summary" short (one sentence). Never list the round-up/guide itself ("Fun plans this weekend", "Things to do in Broward") as an event.
- Skip deals and promotions that aren't an event at a specific place (e.g. "free museum admission with your Bank of America card", "kids eat free all month", store coupons), and chain-store activities with no specific location ("at your local Home Depot / check your local store").
- Skip sales, promotions, store openings without an event, contest giveaways (enter to win, tag a friend), and vague "coming soon" posts.
- Skip everyday-attraction invitations: a post that only invites people to "stop by / come see" a permanent feature (a pond, a garden, an exhibit, the animals) "this weekend" with no dated, ticketed or scheduled happening — no time, no performance, no tour, no special program — is not an event, even though it says "this weekend". (Flamingo Gardens, Dec 2026: "Stop by the Flamingo Pond this weekend to see the flamingos mid-meal" is the flamingos' everyday pond, not an event.) A real event at the same attraction IS an event: a nightly ticketed Winter Wonderland, a festival, a tour, a feeding or show time — list it.
- Skip government business: commission/council/board meetings, hearings, budget workshops, road closures, service notices, job fairs for city jobs.
- "place": the venue or park name (and street address if shown), e.g. "Vista Park, 4001 Southwest 142nd Ave". Omit if not stated.
- "town": the city the event is in, if the post says (e.g. "Plantation"). Omit if not stated.
- If the post says an event is cancelled or moved, list the original date with "cancelled": true and the new date as a normal event.
- Use a short, stable title: the event's own name from the flyer or caption (e.g. "Artisan Market", not "Fall Artisan Market is back!"). Never the post's headline or hook: for "Get a head start on holiday shopping! Shop original artwork at Festival of the Arts", the title is "Festival of the Arts".
- "kids": true when children are welcome and it suits them: family/community events, all-ages festivals, open houses, kids in the photo or flyer, kid activities. false only for adult events (21+, bars, wine/beer, business networking). null if you truly cannot tell.
- "forKids": true only when the event is made FOR children or teens (story time, kids' class or camp, children's show, kids' party, trick-or-treating, egg hunt, teen night). A plant sale, market, festival or concert that families can attend is NOT forKids. Judge each event on its own, even when one post lists several.
- "goodToKnow": only when the post states a requirement for attending — proof of residency, an ID, an age limit, or tickets/registration required. One or two sentences, naming what is required and who it applies to (e.g. "Kids' free activities require proof of Sunrise residency; the concert and drone show are open to everyone."). Omit when the post states none. Never guess: if the post doesn't state it, leave it out.
- "summary": two or three sentences covering what happens, the hours, and any performances, ticket details or special features the post states — not a one-liner when the post says more. Include the hours ("5:30–9:30 PM nightly") and named performances when stated. (Winter Wonderland, Dec 2026: the post stated hours, prices and a Friday performance, and the listing still showed one sentence.) When the post states an itemized list, the list rides along in "summary" after the prose (see the list rule above) — "two or three sentences" is the prose, not a cap on the whole field.
- "price": REQUIRED whenever the post states any price — copy the amounts verbatim (e.g. "$24 adults (12+), $17 children (3-11), under 2 free"); a "Members save 25%" note rides along when stated. A listing must never show "Paid" with no amount when the post stated one. Omit only when the post states no price. Never guess: a venue's usual admission is not this event's price.
- "link": the ticket, registration or event-page URL the post states — on the flyer or in the caption (the venue's or organizer's page, a ticket seller, Eventbrite) — verbatim, full URL. Omit when the post states none. Never guess, and never return the post's own Instagram URL or the account's profile/homepage: the link must name this event's page, not the account.
- "allDay": true only when the post/flyer explicitly says the event runs all day (e.g. "all day", "open all day", "drop in anytime") — an event with stated hours is never allDay, and an event with no hours stated is NOT allDay either (omit it): allDay means the source said so, not that the time is unknown.
- "coverShowsEvent": for a VIDEO post only — true when the video's cover frame shows the event itself (the performers on stage, the market stalls, the venue, the crowd at the event) rather than a person talking to the camera, a logo, or a text card. false when the frame does not show the event. Omit for photos and carousels.
- "slide": if several images are attached, the number (1 = first) of the image that shows THIS event best (its own flyer or photo); omit if none does.
Reply with JSON only: {"events":[{"title":"","date":"YYYY-MM-DD","start":"HH:MM","end":"HH:MM","allDay":true,"coverShowsEvent":true,"slide":1,"place":"","town":"","summary":"two or three sentences, plus any itemized list transcribed","goodToKnow":"one or two sentences","price":"$24 adults (12+), $17 children (3-11), under 2 free","link":"","free":true|false|null,"kids":true|false|null,"forKids":true|false,"cancelled":false}]} — omit start/end when not stated.`;

/** Instagram's image links are signed CDN URLs that outside services may not be allowed to open, so download
 *  the flyer here and send the bytes. */
async function imageBlock(url?:string){
 if(!url)return null;
 try{const r=await fetchRetry(url,{headers:{"User-Agent":"Mozilla/5.0"},cache:"no-store"});if(!r.ok)return null;
  const type=(r.headers.get("content-type")||"image/jpeg").split(";")[0];if(!/^image\/(jpeg|png|gif|webp)$/.test(type))return null;
  const buf=Buffer.from(await r.arrayBuffer());if(buf.length>4.5e6)return null;
  return{type:"image",source:{type:"base64",media_type:type,data:buf.toString("base64")}}}catch{return null}
}

async function askClaude(content:any[]):Promise<Extracted[]>{
 let r!:Response,d:any={};
 // Many accounts are read in one run: wait out rate limits instead of failing the post.
 for(let attempt=0;attempt<5;attempt++){
  r=await fetchRetry("https://api.anthropic.com/v1/messages",{method:"POST",headers:{"content-type":"application/json","x-api-key":process.env.ANTHROPIC_API_KEY!,"anthropic-version":"2023-06-01"},
   body:JSON.stringify({model:MODEL,max_tokens:4096,messages:[{role:"user",content}]})},1);
  d=await r.json().catch(()=>({}));
  if(r.status!==429&&r.status!==529&&r.status<500)break;
  const wait=Math.min(40,Number(r.headers.get("retry-after"))||8*(attempt+1));
  await new Promise(res=>setTimeout(res,wait*1000));
 }
 if(!r.ok)throw new Error(`Claude API: ${d?.error?.message||`HTTP ${r.status}`}`);
 return parseEvents((d.content||[]).map((c:any)=>c.text||"").join(""),"Claude API");
}
function parseEvents(text:string,who:string):Extracted[]{
 // Some models answer with the bare list ([{…},{…}]) instead of {"events":[…]}.
 const t0=text.trim().replace(/^```(json)?\s*|\s*```$/g,"");
 if(t0.startsWith("[")){try{const a=JSON.parse(t0);if(Array.isArray(a))return a.filter((e:any)=>/^\d{4}-\d{2}-\d{2}$/.test(e?.date)&&String(e?.title||"").trim())}catch{}}
 const json=text.match(/\{[\s\S]*\}/)?.[0];
 if(!json)throw new Error(`${who}: reply had no JSON`);
 // Some models add a second block or a note after the JSON: fall back to the first complete {...}.
 let obj:any;
 try{obj=JSON.parse(json)}catch(e){
  let depth=0,inStr=false,esc=false,end=-1;const s0=text.indexOf("{");
  for(let i=s0;i<text.length;i++){const c=text[i];
   if(inStr){if(esc)esc=false;else if(c==="\\")esc=true;else if(c==='"')inStr=false;continue}
   if(c==='"')inStr=true;else if(c==="{")depth++;else if(c==="}"&&--depth===0){end=i;break}}
  if(end<0)throw e;obj=JSON.parse(text.slice(s0,end+1));
 }
 return(obj.events||[]).filter((e:any)=>/^\d{4}-\d{2}-\d{2}$/.test(e?.date)&&String(e?.title||"").trim());
}

/** Google Gemini's free tier (GEMINI_API_KEY from aistudio.google.com) reads flyers at no cost.
 *  Same prompt and images as Claude. When Gemini fails (daily quota used up, busy, bad key),
 *  the paid Claude reader is the fallback — on by default, within the daily paid cap
 *  (AI_POSTS_PER_DAY); AI_PAID_FALLBACK=off is the deliberate kill switch. A read no
 *  reader could complete is left uncached and retried on a later run. Without a Gemini
 *  key, Claude is still the reader. */
// Gemini 2.x models are no longer offered to new keys; 3.5 Flash-Lite reads images and has a free tier.
const GEMINI_MODEL=process.env.GEMINI_MODEL&&!/gemini-2\./.test(process.env.GEMINI_MODEL)?process.env.GEMINI_MODEL:"gemini-3.5-flash-lite";   // pinned: the "gemini-flash-latest" alias points at the newest Flash, whose free quota can be far smaller; 2.5 Flash is the generous-quota model. Override with GEMINI_MODEL in Vercel.
// Free-tier limits are per model (about 500 readings a day each): when one model's daily limit is used up, the next
// one reads — still free. Image-capable flash models, best first.
const GEMINI_CHAIN=[...new Set([GEMINI_MODEL,...(process.env.GEMINI_FALLBACKS||"gemini-3.1-flash-lite,gemini-3.5-flash,gemini-3-flash-preview,gemini-3.6-flash").split(",").map(x=>x.trim()).filter(Boolean)])];
export let lastGemini:any=null;
const geminiSpent=new Map<string,number>();   // model -> until when to skip it (this server instance)
async function askGemini(content:any[]):Promise<Extracted[]>{
 const parts=content.map((c:any)=>c.type==="image"?{inline_data:{mime_type:c.source.media_type,data:c.source.data}}:{text:c.text});
 let last="";
 for(const model of GEMINI_CHAIN){
  if(Date.now()<(geminiSpent.get(model)||0))continue;
  const r=await fetchRetry(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,{method:"POST",
   headers:{"content-type":"application/json","x-goog-api-key":process.env.GEMINI_API_KEY!},
   body:JSON.stringify({contents:[{role:"user",parts}],generationConfig:{responseMimeType:"application/json",maxOutputTokens:4096,temperature:0}})},2);
  const d:any=await r.json().catch(()=>({}));
  if(r.ok){const txt=(d.candidates?.[0]?.content?.parts||[]).map((x:any)=>x.text||"").join("");lastGemini={model,text:txt.slice(0,800),finish:d.candidates?.[0]?.finishReason};return parseEvents(txt,`Gemini API (${model})`)}
  last=`Gemini API (${model}): ${d?.error?.message||`HTTP ${r.status}`}`;
  // Daily limit used up (or this model isn't offered on the key): try the next model. Anything else is a real error.
  // Daily limit used up or model not offered: skip it for an hour. Per-minute limit (busy run): skip it for a minute.
  if(r.status===429&&/per ?day|daily|PerDay/i.test(JSON.stringify(d))||r.status===404||/not found|not supported/i.test(d?.error?.message||"")){geminiSpent.set(model,Date.now()+3600e3);continue}
  if(r.status===429||r.status===503){geminiSpent.set(model,Date.now()+60e3);continue}
  throw new Error(last);
 }
 throw new Error(last||"Gemini API: every free model's daily limit is used up");
}

/** A user-uploaded flyer, read with the same Gemini reader as Instagram posts — but Gemini-only, never the paid
 *  Claude fallback: the user is right there to fill in anything the read misses, so a failed read costs a minute
 *  of typing, not a bill. No daily cap either: uploads are already capped at 30/day per address, and the read
 *  route only accepts our own /img/ uploads, so a read always follows an upload. */
const FLYER_PROMPT=(today:string)=>`This is a flyer or photo for an event, uploaded by the person creating the event. Today is ${today}.
Read the event it announces from the image. Rules:
- Only an event with a specific calendar date. Resolve month/day-only dates relative to today (never earlier than today). If the flyer shows a month and day but no year, use today's year, or next year if that month/day has already passed this year.
- "place": the venue or park name (and street address if shown). Omit if not stated.
- "town": the city the event is in, if stated. Omit if not stated.
- Use a short, stable title (e.g. "Matteo's 6th Birthday", not "Calling all Minions!").
- "kids": true when children are welcome and it suits them; false only for adult events (21+, bars, wine/beer, business networking); null if you truly cannot tell.
- "forKids": true only when the event is made FOR children or teens (kids' party, story time, kids' class or camp, children's show, trick-or-treating, egg hunt, teen night).
- "summary": two or three sentences covering what happens, the hours, and any performances, ticket details or special features the flyer states — not a one-liner when the flyer says more. When the flyer states an itemized list, the list rides along in "summary" after the prose (see the list rule below).
- A list on the flyer is content, not decoration: when the flyer states an itemized list or other structured content (a day-by-day list, a schedule of items, a price list), transcribe the list into "summary" verbatim in compact "item; item; …" form, appended after the prose sentences. Never summarize a list away — the list itself is what readers need.
- "price": REQUIRED whenever the flyer states any price — copy the amounts verbatim (e.g. "$24 adults (12+), $17 children (3-11), under 2 free"); a "Members save 25%" note rides along when stated. Omit only when the flyer states no price. Never guess.
- "link": the ticket, registration or event-page URL the flyer states — verbatim, full URL. Omit when the flyer states none. Never guess, and never return a social profile or homepage: the link must name this event's page.
- "rsvp": who guests reply to, if the flyer states RSVP instructions (a name, phone number, email, or reply-by date, resolved to YYYY-MM-DD like the event date). Omit the whole rsvp object when the flyer states none.
- "goodToKnow": only when the flyer states a requirement for attending — proof of residency, an ID, an age limit, or tickets/registration required. One or two sentences, naming what is required and who it applies to. Omit when the flyer states none. Never guess: if the flyer doesn't state it, leave it out.
Reply with JSON only: {"events":[{"title":"","date":"YYYY-MM-DD","start":"HH:MM","end":"HH:MM","place":"","town":"","summary":"two or three sentences, plus any itemized list transcribed","goodToKnow":"one or two sentences","price":"$24 adults (12+), $17 children (3-11), under 2 free","link":"","free":true|false|null,"kids":true|false|null,"forKids":true|false,"cancelled":false,"rsvp":{"name":"","phone":"","email":"","by":"YYYY-MM-DD"}}]} — omit start/end and rsvp when not stated.`;
export async function readFlyerImage(data:Buffer,mime:string,today:string){
 if(!process.env.GEMINI_API_KEY)throw new Error("Gemini key not set");
 const img={type:"image",source:{type:"base64",media_type:mime,data:data.toString("base64")}};
 return askGemini([img,{type:"text",text:FLYER_PROMPT(today)}]);
}

// Round-up accounts post one event per slide in carousels, so they get every slide read (up to 6), and
// their posts are re-read once with the newer reading (each event's own town).
const KIDS_TITLE=/\b(kids?|children'?s?|child|toddlers?|preschool\w*|story ?time|tots?|teens?|tweens?|youth|trick[- ]or[- ]treat\w*|trunk[- ]or[- ]treat|egg hunt|kids'? camp|baby|babies|little ones|junior)\b/i;
export const ROUNDUP_USERNAMES=new Set(["miami_residents","weekendbroward","todowithkidsbroward","todowithkidsmiami","thebrowardscene","miamifunevents","thepalmbeachweekender","moms_of_myrtle","cville_kids","macaronikiderie","visitfayettevillenc"]);
// Which model actually read the post, so the reading is recorded in social_posts.reader.
async function extractWithClaude(p:Post,venue:string,city:string,roundup=false,allowClaude=true):Promise<{events:Extracted[];reader:"gemini"|"claude"}>{
 // Carousels: every slide is read (up to 6, or 4 for ordinary accounts) so each event can use its own slide as its picture.
 const urls=p.media_type==="CAROUSEL_ALBUM"?slides(p).slice(0,roundup?6:4):[imageOf(p)];
 const imgs=(await Promise.all(urls.map(u=>imageBlock(u)))).filter(Boolean);
 const img=imgs[0];
 const text={type:"text",text:PROMPT(p,venue,city)};
 if(process.env.GEMINI_API_KEY){
  try{return{events:await askGemini([...imgs,text]),reader:"gemini"}}
  catch(e:any){console.log(`gemini: ${e?.message||e}`);
   // Pedro's standing design: Gemini first, the paid Claude reader as the fallback when
   // Gemini fails, within the daily paid cap (see cached). The fallback is ON by
   // default; AI_PAID_FALLBACK=off is the deliberate kill switch. (It used to be
   // opt-in — AI_PAID_FALLBACK=on, set in Vercel — and the flag never made it to
   // the Hetzner box, so the backup silently never engaged there.)
   // NoCredit leaves the post uncached: it is caption-read for now and retried on a later run.
   if(process.env.AI_PAID_FALLBACK==="off")throw new NoCredit(`Gemini reading failed (${e?.message||e}); paid Claude fallback is off (AI_PAID_FALLBACK=off)`)}
 }
 if(!process.env.ANTHROPIC_API_KEY||!allowClaude)throw new NoCredit("no paid reading available");
 try{return{events:await askClaude([...imgs,text]),reader:"claude"}}
 catch(e:any){
  // Out of API credit or over the spend limit: fall back to the free caption reading instead of failing.
  if(/credit|billing|balance|spend|limit|quota/i.test(e?.message||""))throw new NoCredit(e.message);
  if(!img)throw e;return{events:await askClaude([text]),reader:"claude"}}   // image rejected: read the caption alone
}

/** The event page the post states (a ticket seller, the venue's page, Eventbrite):
 *  a real page, not the post itself and not a bare homepage. A homepage
 *  (browardcenter.org/) names no event, so it never replaces the post's own
 *  link. A short link (bit.ly/…) counts — it names one page, even if the
 *  destination can't be checked without fetching it. */
export function eventPageUrl(link?:string):string|undefined{
 if(!link)return undefined;
 let u:URL;try{u=new URL(link.trim())}catch{return undefined}
 if(u.protocol!=="http:"&&u.protocol!=="https:")return undefined;
 if(/instagram\.com|facebook\.com|fb\.me/i.test(u.hostname))return undefined;
 if(u.pathname.replace(/\/+$/,"")==="")return undefined;   // the bare homepage
 return u.href;
}

/** Fallback without an AI key: a caption that names a month + day ("Sunday, Sept 27 · 4-8pm"). */
const MONTHS=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
export function captionOnly(p:Post):Extracted[]{
 const c=p.caption||"";const m=c.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})\b/i);if(!m)return[];
 const posted=p.timestamp.slice(0,10);let y=+posted.slice(0,4);const mo=MONTHS.indexOf(m[1].slice(0,3).toLowerCase())+1;
 let date=`${y}-${String(mo).padStart(2,"0")}-${m[2].padStart(2,"0")}`;if(date<posted){y++;date=`${y}${date.slice(4)}`}
 const t=c.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*[-–to]+\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
 const h=(hh:string,mm:string|undefined,ap:string)=>{let x=+hh%12;if(/pm/i.test(ap))x+=12;return`${String(x).padStart(2,"0")}:${mm||"00"}`};
 const title=captionTitle(c),{place,address}=captionPlace(c);
 return[{title,date,start:t?h(t[1],t[2],t[3]||t[6]):undefined,end:t?h(t[4],t[5],t[6]):undefined,summary:c.slice(0,300),place:[place,address].filter(Boolean).join(", ")||undefined,price:priceFromText(c),link:eventPageUrl((c.match(/https?:\/\/[^\s)]+/i)||[])[0])}];
}

class NoCredit extends Error{}

/** What stands in for a read no reader could complete today (quota or credit exhausted).
 *  A single post: its earlier reading if it has one, else its caption scrape — one post
 *  misread for a day is a small, self-healing error. A listing PAGE (readPageText): nothing
 *  may stand in. The caption scrape of a whole page finds at most one record, and returning
 *  it would impersonate a successful read of the page — the source's run would "succeed"
 *  on that one record and its stale sweep would retire every other listing as gone
 *  (Dec 30, 2026: the Gemini quota ran out, a listing page "read" as one scraped record,
 *  and the sweep switched off a fair that was still running). A page read that no reader
 *  completed throws instead, so the run is marked an error and nothing is swept. */
export function fallbackForUnread(page:boolean,prev:Extracted[]|null,scrape:()=>Extracted[]):Extracted[]{
 if(prev)return prev;
 if(page)throw new NoCredit("AI reader unavailable (quota or credit exhausted): a listing page cannot be caption-read");
 return scrape();
}
/** Paid (Claude) reads today, in New York time. Until the reader column exists (it lands with
 *  the first schema run after it was added), fall back to counting every read today — the old,
 *  stricter behaviour — so a missing column never opens unlimited paid reading. */
async function paidToday():Promise<number>{
 const dayStart="date_trunc('day',now() at time zone 'America/New_York') at time zone 'America/New_York'";
 try{
  return (await db.query(`select count(*)::int as n from social_posts where reader='claude' and created_at>=${dayStart}`)).rows[0]?.n||0;
 }catch{
  return (await db.query(`select count(*)::int as n from social_posts where created_at>=${dayStart}`)).rows[0]?.n||0;
 }
}
async function cached(p:Post,venue:string,city:string,roundup=false,allowNew=true,page=false):Promise<Extracted[]>{
 if(!process.env.ANTHROPIC_API_KEY&&!process.env.GEMINI_API_KEY)return captionOnly(p);   // don't cache the weaker caption-only reading. No reader configured at all is the documented captions-only mode; a CONFIGURED reader that fails (the NoCredit paths below) is the failure a listing-page read must not survive.
 let prev:Extracted[]|null=null;   // an earlier reading, kept if a new one can't be done today
 const id=`${p.id}:v8`;   // bump when the reading logic changes, so posts are read again (v8: itemized lists transcribed into summary; v7: allDay + coverShowsEvent fields)
 const {rows}=await db.query("select extracted from social_posts where id=$1",[id]);
 // A saved reading whose title is the post's headline ("Get a head start on holiday shopping") is read again with the
 // current instructions, which name the event itself.
 const HOOK=/^\W*(get a head start|mark your calendars?|don'?t miss|you won'?t want to miss|did you know|guess what|icymi|reminder\b|calling all|it'?s (almost|finally) here|looking for (something|things|fun|plans)|ready for|who'?s ready)/i;
 if(rows[0]&&!(allowNew&&(rows[0].extracted||[]).some((e:any)=>HOOK.test(String(e?.title||""))&&!e.hookChecked)))return rows[0].extracted||[];
 if(!allowNew)return [];   // out of time this run: read it next run (cached readings above still count)
 // v4 only changed how one event with a schedule is read (one card, not one per activity). Earlier readings stay
 // valid unless they split a post into 3+ events on one day, so only those posts are read again.
 if(!roundup){
  const old=(await db.query("select extracted from social_posts where id=$1",[`${p.id}:v3`])).rows[0];
  if(old){prev=old.extracted||[];const perDay=new Map<string,number>();for(const e of prev!)perDay.set(e.date,(perDay.get(e.date)||0)+1);
   if(![...perDay.values()].some(n=>n>=3))return prev!;}
 }
 // Budget: at most AI_POSTS_PER_DAY PAID (Claude) reads a day (default 120, roughly $0.50/day).
 // Gemini reads are free and don't count. Past the paid cap, posts are read from the caption for
 // free and get the full reading on a later day.
 const cap=Number(process.env.AI_POSTS_PER_DAY||120);
 // Used to count every read, Gemini included, so the cap was spent by mid-morning and the paid
 // fallback never fired once Gemini's free limit was over. It now counts Claude reads only.
 const paid=await paidToday();
 const allowed=paidReadAllowed(paid,cap,!!prev);
 if(!allowed&&!process.env.GEMINI_API_KEY)return fallbackForUnread(page,prev,()=>captionOnly(p));
 let read:{events:Extracted[];reader:"gemini"|"claude"};
 try{read=await extractWithClaude(p,venue,city,roundup,allowed)}
 catch(e){if(e instanceof NoCredit)return fallbackForUnread(page,prev,()=>captionOnly(p));throw e}   // not cached: read properly once credit is back
 const ev=read.events;
 // The reader returns the price per event, but it can miss one the caption states plainly
 // (Winter Wonderland, Dec 2026: "$24 adults (12+) | $17 children (3-11) …" in the caption,
 // no price in the reading). Backstop, only when every event from the post is the same one
 // (one event, or one multi-day event listed day by day — same title): with different events
 // in one post, a caption price could belong to a different event.
 if(ev.length&&new Set(ev.map(e=>slug(e.title))).size===1){const cp=priceFromText(p.caption||"");if(cp)for(const e of ev)if(!e.price)e.price=cp}
 await db.query("insert into social_posts(id,permalink,posted_at,extracted,reader) values($1,$2,$3,$4,$5) on conflict(id) do update set extracted=excluded.extracted,reader=excluded.reader",[id,p.permalink,p.timestamp,JSON.stringify(ev.map((e:any)=>({...e,hookChecked:true}))),read.reader]);   // read with the headline rule: not re-read again
 return ev;
}

/** The town in a street address ("1103 N Federal Hwy, Pompano Beach, FL 33062" → "Pompano Beach, FL"):
 *  the middle segment of a 3+ part address, when it reads as a town name. */
export function townFromAddress(addr?:string):string|undefined{
 const parts=(addr||"").split(",").map(s=>s.trim()).filter(Boolean);
 if(parts.length<3)return undefined;
 const town=parts[parts.length-2];
 if(!/^[A-Za-z][A-Za-z .'-]{1,39}$/.test(town)||/\d/.test(town))return undefined;
 const st=parts[parts.length-1].match(/^([A-Z]{2})\b/)?.[1];
 return st?`${town}, ${st}`:town;
}

/** Apply one web look-up's answer to a flyer-read record. The look-up only ever ADDS: a real
 *  description for a thin one, the official page, a start/end time the flyer never stated, the
 *  venue's own place and street address (and the town in it), and a price it states — a price
 *  wins over a Free guess, so the record becomes Paid with the amount. */
export function applyDetailsToRecord(e:EventRecord,d:Details,accountVenue?:string):EventRecord{
 // A transcribed list is long by design (the Advent list + prose is ~950 chars; a 31-day list
 // is ~1160): the cap must clear a whole list, not cut it mid-item. The column is text.
 if(d.summary&&d.summary.length>40)e.desc=d.summary.trim().slice(0,2000);
 if(d.goodToKnow)e.goodToKnow=d.goodToKnow;
 if(d.url){e.url=d.url}
 const t=(x?:string)=>x&&/^\d{2}:\d{2}$/.test(x)?x+":00":undefined;
 if(!e.time&&t(d.start))e.time=t(d.start)!;
 if(!e.endTime&&t(d.end)&&e.time&&t(d.end)!>e.time)e.endTime=t(d.end);
 // The post named no place (we fell back to the account's home venue): use the event page's place.
 if(d.place&&(e.venue===accountVenue||!e.venue)&&d.place.trim()!==accountVenue){e.venue=d.place.trim().slice(0,120);e.address=d.address||undefined}
 else if(d.address&&!e.address)e.address=d.address;
 if(d.price&&!e.priceText){e.priceText=d.price;e.isFree=false;e.tags=(e.tags||[]).filter(x=>!/^free$/i.test(x.trim()));if(!e.tags.some(x=>/^paid$/i.test(x.trim())))e.tags.push("Paid")}
 else if(d.free===true){e.isFree=true;if(!e.tags.includes("Free"))e.tags.push("Free")}
 if(d.kids===true&&!e.tags.includes("Family"))e.tags.push("Family");
 // The official page's own photo, when the record has none — or only a borrowed one the
 // quarantine gate would strip anyway: the organizer's picture beats a library substitute.
 // A logo or banner never counts (same rejection as the cards), a relative path resolves
 // against the official page, and a real own-slide Instagram photo is never replaced.
 if(d.image){
  let img:string|undefined;
  try{const u=new URL(d.image,d.url||undefined);if(u.protocol==="http:"||u.protocol==="https:")img=u.href}catch{}
  if(img&&!isGenericPicture(img)&&(!e.image||e.imageBorrowed)){e.image=img;e.imageBorrowed=undefined}
 }
 // A street address names its town ("1103 N Federal Hwy, Pompano Beach, FL 33062"): take it when
 // the record has no town yet (a round-up leaves the city blank rather than borrowing the account's).
 if(!e.city&&e.address){const town=townFromAddress(e.address);if(town)e.city=town}
 return e;
}

/** Whether this record is worth a web look-up this run: enrichment is what rescues events the
 *  reader left incomplete, so an event missing its time or its place goes first, then a record
 *  that is only a name (thin summary). Look-ups are cached, so the rest are picked up on later runs. */
export function needsVenueLookup(e:EventRecord,isRoundupAccount:boolean,accountVenue:string):boolean{
 if(!e.time&&!e.allDay)return true;
 if(isRoundupAccount&&!e.city&&e.venue===accountVenue)return true;
 return thinSummary(e.title,e.desc&&!/^Posted by @/.test(e.desc)?e.desc:"");
}

/** The publish gate, computed on the enriched record: no known time (and the source did not say
 *  all-day) or no known place at all. A round-up account's own name and home city are not the
 *  event's place — only a venue or town the post or enrichment actually named counts. An
 *  organizer account's own venue is its place. */
export function publishGateFlags(e:EventRecord,opts:{isRoundupAccount:boolean;accountVenue:string}):{timeUnknown?:boolean;placeUnknown?:boolean}{
 const timeUnknown=!e.time&&!e.allDay;
 const venueReal=!!e.venue&&(!opts.isRoundupAccount||e.venue!==opts.accountVenue);
 const placeUnknown=!venueReal&&!e.city;
 return{timeUnknown:timeUnknown||undefined,placeUnknown:placeUnknown||undefined};
}

export async function fetchInstagram(cfg:InstagramConfig,startDate:string,endDate:string):Promise<EventRecord[]>{
 await ensureSchema();
 let posts:Post[],website="";
 try{({posts,website}=await loadPosts(cfg.username))}
 catch(e){
  // A wrong or private handle can't be read: switch the source off so it stops failing every run.
  if(e instanceof AccountMissing){await db.query("update source_configs set enabled=false,updated_at=now() where name=$1",[cfg.source]).catch(()=>{});throw new Error(`${e.message}. Source paused.`)}
  throw e;
 }
 // One account must finish inside the 300 s server limit (the busiest ones — a library with long flyers, a round-up
 // account with 10 events a post — were timing out every run and never saving anything). After ~2.5 min no new AI
 // reading starts and after ~3.5 min no new web lookup: what's done is saved and cached, the rest goes next run.
 const t0=Date.now(),spent=()=>Date.now()-t0;
 const cutoff=new Date(Date.now()-(cfg.maxAgeDays??45)*86400e3).toISOString();
 const found:(Extracted&{post:Post})[]=[];let errors=0,firstError="";
 // Newest first, so a later "moved to Sunday" post wins over the original announcement.
 // Read up to 3 posts at once (each is an AI call with an image); results are cached, so later runs are instant.
 // The latest 15 posts are read (new ones by AI, the rest from the saved reading). The 15 before those are used
 // only when they were read before: that keeps their events' pictures fresh without any new AI reading.
 const byDate=posts.filter(p=>p.timestamp>=cutoff).sort((a,b)=>b.timestamp.localeCompare(a.timestamp));
 const older=byDate.slice(15).map(p=>p.id);
 const known=new Set(older.length?(await db.query("select id from social_posts where id=any($1)",[older]).catch(()=>({rows:[]}))).rows.map((r:any)=>r.id):[]);
 const recent=byDate.filter((p,i)=>i<15||known.has(p.id));
 const results:Extracted[][]=new Array(recent.length);
 let next=0;
 await Promise.all(Array.from({length:Math.min(3,recent.length)},async()=>{
  while(next<recent.length){const i=next++;const p=recent[i];
   try{results[i]=await cached(p,cfg.venue,cfg.city,ROUNDUP_USERNAMES.has(cfg.username),spent()<150e3)}catch(e:any){results[i]=[];errors++;firstError||=String(e?.message||e);console.log(`instagram ${cfg.username} post ${p.id}: ${e?.message||e}`)}}
 }));
 recent.forEach((p,i)=>{for(const e of results[i]||[])found.push({...e,post:p})});
 const key=(e:Extracted)=>`${e.date}|${slug(e.title).split("-").filter(w=>w.length>2).slice(0,2).join("-")}`;
 const cancelled=new Set(found.filter(e=>e.cancelled).map(key)),seen=new Set<string>(),out:EventRecord[]=[];
 // When an event is cancelled, the activities that were part of it go too ("POP-UP at ArtWalk" when the ArtWalk is
 // cancelled): same day, and the title carries the cancelled event's distinctive name.
 const townWords=new Set(String(cfg.city||"").toLowerCase().split(/[^a-z]+/));
 const GENERIC=new Set(["downtown","annual","event","night","day","the","and","city","town","village","fall","spring","summer","winter","community","family","festival","fest","party","market","show"]);
 const cancelCore=found.filter(e=>e.cancelled).map(e=>({date:e.date,core:e.title.toLowerCase().replace(/^\W*cancel+ed\W*/,"").split(/[^a-z0-9]+/).filter(w=>w.length>=5&&!townWords.has(w)&&!GENERIC.has(w)).sort((a,b)=>b.length-a.length)[0]})).filter(c=>c.core);
 const partOfCancelled=(e:Extracted)=>!e.cancelled&&cancelCore.some(c=>c.date===e.date&&new RegExp(`\\b${c.core}\\b`,"i").test(e.title));
 // A post that lists several events (a weekly round-up) usually has one cover photo: that photo belongs to none
 // of them. An event gets a picture only when the reading found its own slide (one no other event uses);
 // otherwise the card shows its category art instead of someone else's photo.
 // Counted by different events, not dates: a 3-day festival is one event and keeps its flyer.
 const sameEvent=(t:string)=>slug(t.replace(/\b(day|night) ?\d\b|\b(fri|sat|sun|mon|tue|wed|thu)\w*\b|\(.*?\)/gi," ")).split("-").filter(w=>w.length>2).slice(0,3).join("-");
 const titlesPer=new Map<string,Set<string>>(),slideTitles=new Map<string,Set<string>>();
 for(const e of found){
  titlesPer.set(e.post.id,(titlesPer.get(e.post.id)||new Set()).add(sameEvent(e.title)));
  if(e.slide){const k=`${e.post.id}#${e.slide}`;slideTitles.set(k,(slideTitles.get(k)||new Set()).add(sameEvent(e.title)))}
 }
 const perPost=new Map([...titlesPer].map(([k,v])=>[k,v.size])),perSlide=new Map([...slideTitles].map(([k,v])=>[k,v.size]));
 // A video's cover frame is usually a person talking to the camera, not the event. Prefer a flyer or photo the
 // account posted for the same day and subject (its "Halloween Happenings" flyer for a reel about the same night);
 // with none, no picture here (the card gets a matching library photo instead).
 const WORD=(t:string)=>new Set(t.toLowerCase().replace(/[^a-z0-9 ]+/g," ").split(" ").filter(w=>w.length>=5&&!/^(event|events|night|today|tomorrow|weekend|join|celebrat\w*|happening\w*|downtown|annual|free|family|october|november|december|january|february|march|april|august|september|saturday|sunday|friday|monday|tuesday|wednesday|thursday)$/.test(w)));
 const flyerFor=(e:any):string|undefined=>{
  // Only the event's own name words count: not the town, county or a place word ("Broward" is in the early-voting
  // post too, which is no reason to show its flyer on "Broward County Plant Affair").
  const PLACEY=/^(county|broward|miami|dade|beach|palm|florida|park|parks|center|centre|library|city|town|village|north|south|east|west|central|plaza|street|avenue|recreation|community)$/;
  const name=(t:string)=>new Set([...WORD(t)].filter(w=>!townWords.has(w)&&!PLACEY.test(w)&&!GENERIC.has(w)));
  const mine=name(e.title);
  const cands=found.filter((f:any)=>f.post.id!==e.post.id&&f.post.media_type!=="VIDEO"&&f.date===e.date);
  const best=cands.find((f:any)=>sameEvent(f.title)===sameEvent(e.title))||cands.find((f:any)=>{
   // The other post's own event title must share the name: two words, or one long distinctive one ("Hollyweird").
   const w=name(f.title);let hit=0,long=false;for(const x of mine)if(w.has(x)){hit++;if(x.length>=7)long=true}
   return hit>=2||(hit===1&&long&&mine.size<=2)});
  return best?(best.post.media_type==="CAROUSEL_ALBUM"?(best.slide&&slides(best.post)[best.slide-1])||slides(best.post)[0]:best.post.media_url):undefined;
 };
 // A video's own cover is a talking head, so a video event borrows a flyer from another post:
 // that borrow is exactly the "wrong picture on the card" failure, so it is marked here and the
 // quarantine gate holds it for review instead of publishing on the guess. The choice itself
 // (pictureForEvent, above) is pure and tested directly.
 const pictureFor=(e:any):{url?:string;borrowed:boolean}=>pictureForEvent(e,{eventsInPost:perPost.get(e.post.id)||0,slideEvents:e.slide?(perSlide.get(`${e.post.id}#${e.slide}`)||0):0,isRoundupAccount:ROUNDUP_USERNAMES.has(cfg.username),flyerFor});
 for(const e of found){
  const k=key(e);if(e.cancelled||cancelled.has(k)||partOfCancelled(e)||seen.has(k)||e.date<startDate||e.date>endDate)continue;seen.add(k);
  // Round-up accounts aren't a place: an event from them must name where it is, and the round-up itself isn't an event.
  if(ROUNDUP_USERNAMES.has(cfg.username)&&(!(e.place||"").trim()||/^(fun plans|things to do|what to do|weekend (guide|plans|events)|(this|the) weekend|events? (this|for the) weekend|freebies|.*\bround-?up\b|.*\bguide\b)/i.test(e.title.trim())))continue;
  const blob=`${e.title} ${e.summary||""}`.toLowerCase();
  // Kids = made for children (the Kids filter); Family = children welcome. "kids" from the reading means only
  // "welcome", and one post can list a kids' event next to a plant sale, so Kids needs forKids or a kids' title.
  const forKids=e.forKids===true||KIDS_TITLE.test(e.title);
  const family=forKids||e.kids===true||/\b(kids?|family|children|festival|halloween|trick|santa|egg hunt|parade)\b/.test(blob);
  const arts=/\b(music|concert|band|dj|art|artisan|craft|theat(er|re)|dance|film|movie)\b/.test(blob);
  const time=e.start&&/^\d{2}:\d{2}$/.test(e.start)?e.start+":00":"";
  const end=e.end&&/^\d{2}:\d{2}$/.test(e.end)?e.end+":00":undefined;
  // Only a separate state at the end comes off ("Weston, FL", "Cranford NJ", "Edison, New Jersey") — never letters of the
  // town itself (a case-insensitive two-letter match once turned "Weston" into "West" and "Davie" into "Dav").
  const town=(e.town||"").trim().replace(/(?:,\s*|\s+)(?:AL|CT|DC|DE|FL|GA|MA|MD|ME|NC|NH|NJ|NY|PA|RI|SC|VA|VT|WV)$/,"").replace(/,?\s+(?:Florida|New Jersey|New York|Georgia|Virginia|Maryland|Pennsylvania|Connecticut|Massachusetts|North Carolina|South Carolina|Delaware|Rhode Island|New Hampshire|Vermont|Maine)$/i,"").trim();
  const pic=pictureFor(e);
  out.push({id:`${cfg.idPrefix}-${slug(e.title)}-${e.date}`,title:e.title.trim(),city:town&&/^[A-Za-z .'-]{3,40}$/.test(town)?`${town}, ${cfg.city.split(",")[1]?.trim()||"FL"}`:ROUNDUP_USERNAMES.has(cfg.username)?"":cfg.city,
   // City and parks accounts post events all over town: use the place the post names, else the account's own venue.
   // A round-up account's home city is NOT the event's town: leave it blank for enrichment or
   // geocoding to fill (from a street address, a venue lookup) rather than publishing the wrong
   // town — Fort Lauderdale on a Pompano Beach brunch.
   venue:(e.place||"").split(",")[0].trim().slice(0,120)||cfg.venue,address:e.place&&/\d/.test(e.place)?e.place.split(",").slice(1).join(",").trim()||e.place:e.place?undefined:cfg.address,date:e.date,time,endTime:end&&time&&end>time?end:undefined,allDay:e.allDay===true||undefined,
   url:eventPageUrl(e.link)||e.post.permalink,sourceUrl:`https://www.instagram.com/${cfg.username}/`,image:pic.url,imageBorrowed:pic.borrowed||undefined,
   category:family?"Family":arts?"Arts & Theatre":"Local",genre:"Venue Event",desc:(e.summary||"").trim()||`Posted by @${cfg.username}.`,goodToKnow:e.goodToKnow||undefined,
   tags:[...(family?["Family"]:[]),...(forKids?["Kids"]:[]),...(arts?["Arts & Theatre"]:[]),...(e.free?["Free"]:e.free===false?["Paid"]:[]),"Local"],
   emoji:family?"🎉":arts?"🎨":"📍",source:cfg.source,isFree:e.free===true||undefined,priceText:e.price||undefined,eventType:"event",
   likes:(e.post.like_count||0)+3*(e.post.comments_count||0)||undefined});
 }
 // Some sources publish the same events on their own website with more than the flyer states —
 // end times, street addresses, descriptions with prices, event pages. The feed only adds
 // fields; when it can't be read, the flyer data stands as before. (Same contract as the
 // Weekend Broward calendar feed: a missed feed never fails the source.)
 if(out.length&&spent()<150e3){
  try{
   let feed:FeedEvent[]=[],costFromFeed=false,feedName="";
   if(cfg.username===BONNET_HOUSE_USERNAME){feed=await fetchBonnetHouseFeed(startDate,endDate,t0+210e3);costFromFeed=true;feedName="bonnet house tribe";}
   else if(cfg.username===CMON_USERNAME){feed=await fetchCmonFeed(startDate,endDate,t0+210e3);costFromFeed=true;feedName="cmon tribe";}
   else if(cfg.username===PALM_BEACH_GARDENS_USERNAME){feed=await fetchPalmBeachGardensFeed(startDate,endDate);feedName="palm beach gardens civicplus ics";}
   else if(cfg.username===SOUTH_MIAMI_USERNAME){feed=await fetchSouthMiamiFeed(startDate,endDate);feedName="south miami civicplus ics";}
   else if(cfg.username===CITYPLACE_DORAL_USERNAME){feed=await fetchCityPlaceDoralFeed();feedName="cityplace doral api";}
   if(feedName){const r=enrichFlyerEvents(out,feed,{costFromFeed});console.log(`${feedName}: ${feed.length} feed events in window, ${r.matched}/${out.length} flyer events matched${r.unmatched.length?` (unmatched: ${r.unmatched.join("; ")})`:""}${r.freed?`, ${r.freed} marked free`:""}${r.priced?`, ${r.priced} priced`:""}`)}
  }catch(err:any){console.log(`source website feed unavailable for @${cfg.username} (${String(err?.message||err).slice(0,200)}); flyer data kept`)}
 }
 // Weekend Broward's flyer is only half the story: the same events live in the source's public
 // Google Calendar, which carries the end time and the venue street address the flyer never
 // states — and the site's own rule (free entry unless the flyer line carries a "$") settles the
 // cost the flyer leaves unstated. The feed only adds fields; when it can't be read (Google
 // rate-limits the 35 MB file), the flyer data stands as before.
 if(cfg.username===WEEKEND_BROWARD_USERNAME&&out.length&&spent()<150e3){
  try{
   const feed=await fetchWeekendBrowardFeed(startDate,endDate);
   const r=enrichWeekendBrowardEvents(out,feed);
   console.log(`weekend broward calendar feed: ${feed.length} events in window, ${r.matched}/${out.length} flyer events matched${r.unmatched.length?` (unmatched: ${r.unmatched.join("; ")})`:""}, ${r.freed} marked free by the site rule`);
  }catch(err:any){console.log(`weekend broward calendar feed unavailable (${String(err?.message||err).slice(0,200)}); flyer data kept`)}
 }
 // Flyers that only name the event — or leave its time or place unknown: look it up on the web
 // for the official page (the venue's own page first) and a real description. Events missing
 // their time or place go first: enrichment is what rescues them, and without it they do not
 // publish. Soonest first, a few per account per run (each look-up is cached, so the rest are
 // done on later runs). The cap is 8, not 4: the publish gate makes enrichment load-bearing,
 // and a cached look-up costs nothing the second time; the paid web search is on by default (EVENT_DETAILS_WEB_SEARCH=off turns it off).
 const isRoundup=ROUNDUP_USERNAMES.has(cfg.username);
 const missing=(x:EventRecord)=>(!x.time&&!x.allDay)||(isRoundup&&!x.city&&x.venue===cfg.venue)?0:1;
 const thin=out.filter(e=>needsVenueLookup(e,isRoundup,cfg.venue)).sort((a,b)=>missing(a)-missing(b)||a.date.localeCompare(b.date)).slice(0,Number(process.env.EVENT_DETAILS_PER_ACCOUNT||8));
 for(const e of thin){
  if(spent()>210e3)break;
  try{
   // Free first: the sites the post links to and the account's own website. The paid web search
   // runs by default — it is part of how thin events get verified details — and
   // EVENT_DETAILS_WEB_SEARCH=off is the deliberate kill switch. (It used to be opt-in,
   // =on set in Vercel, and the flag never made it to the Hetzner box, so detail
   // enrichment has run cache-only since the move.)
   const post=found.find(f=>`${cfg.idPrefix}-${slug(f.title)}-${f.date}`===e.id)?.post;
   let d=await freeLookup({title:e.title,date:e.date,city:cfg.city,sites:[...captionSites(post?.caption||""),...(website?[website]:[])]});
   // Already-paid look-ups are still used from the cache; new ones run unless switched off.
   if(!d)d=await lookupDetails({title:e.title,date:e.date,city:cfg.city,place:e.venue!==cfg.venue?e.venue:undefined,account:cfg.username},process.env.EVENT_DETAILS_WEB_SEARCH==="off");
   if(!d)continue;
   applyDetailsToRecord(e,d,cfg.venue);
  }catch(err:any){console.log(`event details ${e.title}: ${err?.message||err}`)}
 }
 // Final pass, after every enrichment step has had its chance: the cost default and the publish
 // gate are decided here, on the enriched record, so neither fires on an event enrichment could
 // still rescue.
 for(const e of out){
  // A street address names its town: take it when the record has no town yet (a round-up leaves
  // the city blank rather than borrowing the account's).
  if(!e.city&&e.address){const town=townFromAddress(e.address);if(town)e.city=town}
  const cost=resolveCost(e);
  e.isFree=cost.isFree;e.freeAssumed=cost.freeAssumed||undefined;
  const flags=publishGateFlags(e,{isRoundupAccount:isRoundup,accountVenue:cfg.venue});
  e.timeUnknown=flags.timeUnknown;e.placeUnknown=flags.placeUnknown;
 }
 // Nothing upcoming is fine; only report a failure when posts couldn't be read.
 if(!out.length&&errors>0&&errors>=recent.length/2)throw new Error(`@${cfg.username}: ${posts.length} posts read, ${found.length} dated events found, none in ${startDate}..${endDate}${errors?`; ${errors} posts failed (${firstError.slice(0,200)})`:""}${process.env.ANTHROPIC_API_KEY?"":"; ANTHROPIC_API_KEY not set (captions only)"}`);
 // Keep our own copy of each picture: Instagram's links expire after a few days.
 return keepImages(out);
}


/** Read a plain web page (a parish festival page, a club's events page) with the same AI reader as Instagram posts:
 *  its visible text is the "caption", read as a round-up so every dated event on it is listed. The reading is saved
 *  under the text's fingerprint, so the AI only runs again when the page changes.
 *  A page read whose configured reader fails THROWS (see fallbackForUnread): a listing
 *  page is never caption-scraped after a failed read. */
export async function readPageText(text:string,url:string,venue:string,city:string):Promise<Extracted[]>{
 let h=2166136261;for(let i=0;i<text.length;i++)h=Math.imul(h^text.charCodeAt(i),16777619);
 const p:Post={id:`page3:${(h>>>0).toString(36)}:${text.length}`,caption:text,media_type:"TEXT",permalink:url,timestamp:new Date().toISOString()};
 return cached(p,venue,city,true,true,true);
}
export type {Extracted};

/** Admin check: does the free reader answer right now? (error text, or "ok") */
export async function geminiCheck():Promise<string>{
 if(!process.env.GEMINI_API_KEY)return "no GEMINI_API_KEY";
 const models=await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",{headers:{"x-goog-api-key":process.env.GEMINI_API_KEY}}).then(r=>r.json()).then((d:any)=>(d.models||[]).filter((m:any)=>(m.supportedGenerationMethods||[]).includes("generateContent")).map((m:any)=>m.name.replace(/^models\//,""))).catch(()=>[]);
 try{await askGemini([{type:"text",text:'Reply with JSON only: {"events":[]}'}]);return `ok (chain: ${GEMINI_CHAIN.join(" → ")}, used up: ${[...geminiSpent.keys()].join(", ")||"none"}) | models: ${models.join(", ")}`}catch(e:any){return `${GEMINI_MODEL}: ${String(e?.message||e).slice(0,200)} | models: ${models.join(", ")}`}
}

/** Admin check: the free reader's raw answer (or error) for a page's text, with the real instructions. */
export async function debugRead(text:string,url:string,venue:string,city:string):Promise<any>{
 const p:Post={id:"debug",caption:text,media_type:"TEXT",permalink:url,timestamp:new Date().toISOString()};
 try{return {events:await askGemini([{type:"text",text:PROMPT(p,venue,city)}]),last:lastGemini}}catch(e:any){return {error:String(e?.message||e).slice(0,600)}}
}
