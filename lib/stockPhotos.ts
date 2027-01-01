import {db} from "./db";
import {storeImage} from "./images";
import * as images from "./images";
import {TOPICS, NEVER, REJECTED_PHOTO_IDS, type Topic} from "./stockPhotoData";
export {TOPICS};
import {decidedTopics,titleKey,redecideKeys} from "./photoTopic";

// Events with no picture of their own (a library program, a city class) get a real photo of that kind of event from
// Pixabay (free; copies may be kept). A small library is built once: several photos per event type, saved on our side.
// Which photo an event gets depends only on the event itself — its title and its venue — so its card and its page
// (and every date of a recurring event) show the same one, while different events of the same type rotate through
// different photos. The pick never consults what else is on the page: a feed card and the event's own page resolve
// the same photo, because the same event fed through either route carries the same title and venue.
// Real event photos always come first; these only replace the plain emoji tiles.
// must: the photo's own tags on Pixabay have to name the subject (a train ride's photo must be tagged train).
const DESC_OK=new Set(["halloween","pumpkin","oktoberfest","christmas","easter","fireworks","chess","lego","videogames","knitting","train","garden","cars","pets","farmersmarket","yoga","soccer","basketball","baseball","tennis","swim","golf","dance","concert","theater","movie","painting","stem"]);
const CULTURE_DANCE=/\b(african|caribbean|latin\w*|salsa|bachata|merengue|cumbia|flamenco|folkl\w*|haitian|bollywood|hula|samba|capoeira|bomba|polynesian|hispanic|mariachi|indian|chinese|lion dance)\b/i;
export function topicFor(e:{title?:string;desc?:string;category?:string;tags?:string[];source?:string;venue?:string}):string{
 const lib=/library|branch/i.test(`${e.source||""} ${e.venue||""}`);
 const t=String(e.title||""),d=String(e.desc||"").slice(0,300),tags=(e.tags||[]).filter(x=>!/^(local|free|paid|indoor|outdoor|tickets|drop-in|family|kids|adults?|teens?|seniors|health (&|and) wellness|education|lifelong learning|community events|major events|program)$/i.test(x.trim())&&!(lib&&/^music$/i.test(x.trim()))).join(" | ");
 const pick=(x:string,allowed?:Set<string>)=>x.trim()?TOPICS.find(p=>p.key!=="community"&&(!allowed||allowed.has(p.key))&&p.re.test(x))?.key:undefined;
 let k=pick(t)||pick(tags)||pick(d,DESC_OK);
 // Cultural dance and drumming get cultural dancers, not ballet.
 if((k==="dance"||k==="concert")&&CULTURE_DANCE.test(`${t} ${d}`)&&/\b(danc\w*|drum\w*)\b/i.test(t))k="culture";
 if(k)return k;
 if(lib)return "library";
 if(/parks?\b|recreation|nature center/i.test(`${e.source||""} ${e.venue||""}`))return "nature";
 return "community";
}

let ready:Promise<unknown>|null=null;
const schema=()=>ready??=db.query("create table if not exists stock_photos(topic text not null,photo_id bigint not null,image text not null,created_at timestamptz default now(),primary key(topic,photo_id))").catch(()=>{ready=null});
let cache:{at:number;by:Map<string,string[]>}|null=null;
async function library(){
 if(cache&&Date.now()-cache.at<10*60e3)return cache.by;
 await schema();
 const by=new Map<string,string[]>();
 for(const r of (await db.query("select topic,photo_id,image from stock_photos order by topic,photo_id").catch(()=>({rows:[]}))).rows){if(REJECTED_PHOTO_IDS.has(Number(r.photo_id)))continue;const l=by.get(r.topic)||[];l.push(r.image);by.set(r.topic,l)}
 cache={at:Date.now(),by};return by;
}
const hash=(s:string)=>{let h=2166136261;for(const c of s.toLowerCase().replace(/[^a-z0-9]+/g,""))h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0};

// A type that has no photos yet (or lost them) borrows from the closest related type.
const NEXT:Record<string,string>={kidshalloween:"halloween",halloweenparty:"halloween",fallfestival:"festival",kidschristmas:"christmas",holidaylights:"christmas",kidscooking:"food",winetasting:"food",dayofdead:"culture",diwali:"culture",discussion:"language",library:"reading",workshop:"career",kidsmusic:"kids",kidsdance:"kids",kidsart:"crafts",kidstheater:"kids",kidsyoga:"kids",kidssports:"kids",kidsgames:"kids",soccer:"sports",basketball:"sports",baseball:"sports",tennis:"sports",swim:"sports",golf:"sports",fitness:"sports",sports:"kids",
 pets:"animals",animals:"nature",cars:"festival",history:"culture",culture:"festival",health:"community",seniors:"community",teens:"community",career:"community",civic:"career",
 language:"reading",sensory:"baby",festival:"blockparty",kids:"baby",music:"concert",arts:"painting",community:"festival",blockparty:"concert",concert:"festival",
 dance:"theater",theater:"concert",movie:"theater",yoga:"fitness",artfair:"painting",market:"farmersmarket",food:"market",boat:"beach",beach:"nature",nature:"garden",
 crafts:"painting",painting:"crafts",tech:"stem",reading:"storytime",games:"kidsgames",cardgames:"games",videogames:"games",photography:"arts",
 storytime:"kids",baby:"kids"};

// Seniors programs (55+, chair exercise) get seniors photos rather than a dance troupe or a gym.
const SENIOR_SWAP=new Set(["dance","fitness","yoga","sports","concert","music","community"]);
const forSeniors=(e:{title?:string;desc?:string;tags?:string[]})=>/(\b(seniors?|older adults|chair (dance|yoga|volleyball|exercise\w*)|silver club|golden years)\b|\b[5-6]\d\+)/i.test(`${e.title||""} ${(e.tags||[]).join(" ")}`);
// Who it's for matters: a toddler "Music & Movement" gets a children's music class, not a rock concert.
const KID_VERSION:Record<string,string>={halloween:"kidshalloween",christmas:"kidschristmas",food:"kidscooking",library:"storytime",workshop:"kids",concert:"kidsmusic",music:"kidsmusic",dance:"kidsdance",theater:"kidstheater",painting:"kidsart",arts:"kidsart",crafts:"kidsart",
 artfair:"kidsart",yoga:"kids",fitness:"kidssports",sports:"kidssports",games:"kidsgames",reading:"storytime",tech:"stem",community:"kids",festival:"kids",teens:"kids",
 career:"kids",language:"kids",health:"kids",seniors:"kids",history:"kids",culture:"kids",movie:"kids"};
const SPECIFIC=new Set(["chess","cardgames","lego","videogames","knitting","train","golf","tennis","swim","shooting","basketball","baseball","soccer","cars","oktoberfest","diwali","dayofdead","easter","fireworks","winetasting","photography","boat","pets","yoga"]);
export const forKids=(e:{title?:string;desc?:string;tags?:string[];ageMax?:number|null})=>
 (e.ageMax!=null&&e.ageMax<=12)||/\b(toddlers?|preschool\w*|pre-?k|kids?|children'?s?|child|bab(y|ies)|infants?|story ?time|tots|little ones|tweens?|kinder\w*|ages? [0-9])\b/i.test(`${e.title||""} ${String(e.desc||"").slice(0,300)} ${(e.tags||[]).join(" ")}`);

/** The library photo for an event with no picture ("" only when nothing
 *  honest exists yet — see below). `avoid`: the event's own picture only —
 *  so a backup never equals the primary. Never a page's used photos: the
 *  pick is a pure function of the event (title + venue), so the feed card,
 *  the detail page and /me all resolve the same photo for the same event.
 *  Two events with the same title at different venues seed differently by
 *  construction, so a day's list does not show one photo on two different
 *  events; the same title at the same venue is one recurring event and keeps
 *  one photo on every date.
 *  The corrected rule (Dec 21, 2026): every event gets a photo, no
 *  exceptions — the photo must be related; if the library has no fitting
 *  photo, ADD one, never leave a card photo-less. So the resolution runs:
 *  the decided topic's own photo, else the closest related type (one NEXT
 *  hop), else a curated related topic (resolvePhotoTopic). Only when no
 *  related photo exists at all does this fall back to the last resort: a
 *  community-gathering photo (see pickCommunityPhoto) — the honest generic,
 *  related in the broadest sense to any local event, so the card is never
 *  empty. The event is still logged on the missing-photo list
 *  (fallback "generic:community", topic "") so its type gets added on the
 *  next ingest, and the card keeps the most related honest picture it has —
 *  the venue/organizer photo, which the callers already prefer — until then.
 *  `opts.forBackup`: a backup pick for an event that already has a photo —
 *  those never log (the event is not missing a photo). */
export async function stockPicture(e:{title:string;desc?:string;category?:string;tags?:string[];ageMax?:number|null;source?:string;venue?:string|null},avoid?:Set<string>,opts?:{eventId?:string;forBackup?:boolean}):Promise<string>{
 const by=await library();
 // The AI reader's choice for this title (lib/photoTopic) wins; keyword rules are the fallback until it's read.
 const ai=(await decidedTopics().catch(()=>new Map<string,string>())).get(titleKey(e.title));
 const {topic,kind}=resolvePhotoTopic(e,ai);
 if(!topic){
  // Last resort (Fix C, Dec 22, 2026): no exact topic and no related one.
  // The event still gets a photo — a community-gathering one — instead of
  // shipping with no image at all. Only the community topic's own photos
  // are used (no NEXT borrow), so it never shows a random topic's photo.
  // The gap is still logged (fallback "generic:community", topic "") so the
  // monthly review sees the missing type and adds a fitting photo.
  const generic=pickCommunityPhoto(`${e.title}\n${e.venue||""}`,avoid,by);
  if(!opts?.forBackup)await logMissingPhoto({title:e.title,venue:e.venue,eventId:opts?.eventId,topic:"",fallback:generic?"generic:community":"none"});
  return generic;
 }
 // A named subject with no photo in the library gets nothing borrowed from
 // another type: a Day of the Dead card with a park path (or dancers) is
 // worse than no photo at all — the type is queued to be added instead
 // (logMissingPhoto below records it, and the fill plan serves it first).
 if(SPECIFIC.has(topic)&&!(by.get(topic)||[]).length){
  if(!opts?.forBackup)await logMissingPhoto({title:e.title,venue:e.venue,eventId:opts?.eventId,topic,fallback:"none"});
  return "";
 }
 const {photo,from}=pickLibraryPhotoWithSource(topic,`${e.title}\n${e.venue||""}`,avoid,by);
 if(!opts?.forBackup){
  const fb=missingFallback(kind,from,topic,photo);
  if(fb)await logMissingPhoto({title:e.title,venue:e.venue,eventId:opts?.eventId,topic,fallback:fb});
 }
 return photo;
}

// A topic the readings couldn't pin exactly still has a genuinely related
// picture when the event itself names where or what it is: a theatre venue
// means a theatre photo, a city government holding a meeting means a civic
// one. Each rule is an explicit, curated signal — never an automatic grab
// from whatever topic happens to have photos. When no rule matches, the
// event has no related topic at all: it goes on the missing-photo list
// instead of getting an unrelated picture.
const THEATRE_SIGNALS=/\btheat(er|re)\b|playhouse|performing arts/i;
const CIVIC_WORDS=/\b(rfp|request for proposal|pre[- ]proposal|city council|town council|commission\w* meeting|public hearing|town hall|budget hearing|bid opening)\b/i;
const GOVERNMENT_SOURCE=/\bcity of\b|\btown of\b|\bcounty\b|city hall/i;
const MEETING_WORDS=/\b(conference|meeting|summit|forum)\b/i;
export function relatedTopic(e:{title?:string;desc?:string;source?:string;venue?:string|null}):string{
 const where=`${e.venue||""} ${e.source||""} ${e.title||""}`;
 if(THEATRE_SIGNALS.test(where))return "theater";
 if(CIVIC_WORDS.test(String(e.title||""))||(GOVERNMENT_SOURCE.test(`${e.source||""} ${e.venue||""}`)&&MEETING_WORDS.test(String(e.title||""))))return "civic";
 return "";
}

/** The library topic for an event, and how it was decided: "exact" when the
 *  readings pinned a real subject, "related" when only a curated signal
 *  names a genuinely related type, "none" when nothing does. Pure (no I/O),
 *  so tests can drive it without a database. */
export function resolvePhotoTopic(e:{title?:string;desc?:string;category?:string;tags?:string[];ageMax?:number|null;source?:string;venue?:string|null},ai:string|undefined):{topic:string;kind:"exact"|"related"|"none"}{
 const exact=pickTopic(e,ai);
 if(exact)return{topic:exact,kind:"exact"};
 const rel=relatedTopic(e);
 if(rel)return{topic:rel,kind:"related"};
 return{topic:"",kind:"none"};
}

/** What to record for the monthly missing-photo review: null when the photo
 *  is the decided topic's own (nothing missing), otherwise how the card was
 *  covered — a related topic's photo, a borrowed parent photo, or nothing. */
export function missingFallback(kind:"exact"|"related"|"none",from:string,topic:string,photo:string):string|null{
 if(!photo)return "none";
 if(kind==="exact"&&from===topic)return null;
 if(from!==topic)return `borrowed:${from}`;
 return `related:${topic}`;
}

// The monthly missing-photo review reads this table: one row per distinct
// event (title + venue) whose photo was not its own topic's, with the topic
// the readings settled on and how the card was covered instead. The review
// (monthly-photo-gap-review cron, 1st of each month) groups by topic and adds
// the missing photo types to the library. Written from the read path, so
// repeat renders within 10 minutes are skipped in memory and the upsert is
// one indexed write per event.
let missingReady:Promise<unknown>|null=null;
const missingSchema=()=>missingReady??=db.query(`create table if not exists missing_photos(event_key text primary key,event_id text,title text not null,venue text,topic text not null default '',fallback text not null default 'none',first_seen timestamptz default now(),last_seen timestamptz default now(),occurrences int not null default 1)`).catch(()=>{missingReady=null});
let missingLogged:{at:number;keys:Set<string>}|null=null;
const missingKey=(title:string,venue?:string|null)=>`${titleKey(title)}|${String(venue||"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,50)}`;
async function logMissingPhoto(e:{title:string;venue?:string|null;eventId?:string;topic:string;fallback:string}):Promise<void>{
 try{
  if(missingLogged&&Date.now()-missingLogged.at>10*60e3)missingLogged=null;
  const key=missingKey(e.title,e.venue);
  if(missingLogged?.keys.has(key))return;
  (missingLogged??={at:Date.now(),keys:new Set()}).keys.add(key);
  await missingSchema();
  await db.query(`insert into missing_photos(event_key,event_id,title,venue,topic,fallback) values($1,$2,$3,$4,$5,$6) on conflict(event_key) do update set event_id=coalesce(excluded.event_id,missing_photos.event_id),topic=excluded.topic,fallback=excluded.fallback,last_seen=now(),occurrences=missing_photos.occurrences+1`,
   [key,e.eventId||null,e.title,e.venue||null,e.topic,e.fallback]);
 }catch(err){console.log(`missing photo log: ${String((err as any)?.message||err).slice(0,200)}`)}
}

// Whether a decided topic deserves a fresh read: the card photo is borrowed from another topic
// (the decided topic's own library is empty) AND neither the decided topic nor the borrowed photo's
// topic is what the keyword rules say — two independent readings pointing different ways. A borrow
// alone is not a wrong decision (a kids' Christmas borrowing a Christmas photo is fine, and the
// borrowed photo already is the keyword topic's); the disagreement is what makes it worth re-reading
// now that the topic list may have grown.
export function needsRedecision(decided:string,servedFrom:string,keyword:string):boolean{
 return servedFrom!==decided&&decided!==keyword&&servedFrom!==keyword;
}

// Whether a title the keywords now place in `topic` deserves a fresh read after that topic was
// added: the AI decided it under the old list, so it never had the chance to pick the new one.
export function needsTopicRedecision(decided:string|undefined,keyword:string,topic:string):boolean{
 return !!decided&&decided!==topic&&keyword===topic;
}

const upcomingTitles=()=>db.query(`select distinct on (lower(e.title)) e.title,e.description,e.age_min,e.age_max,e.tags,e.source,e.venue,(e.image_url is null or e.image_url='') as nopic
  from events e where e.status='active' and e.local_date between current_date and current_date+45 order by lower(e.title),e.start_at`);

/** Title keys whose decided photo topic deserves a fresh read (see needsRedecision). Only decisions
 *  older than a week: a re-read that returns the same topic must not be re-flagged on the next run.
 *  Upcoming events only, no-photo-of-their-own first. */
export async function borrowedDecisions(limit=40):Promise<string[]>{
 const by=await library();
 const {rows:dec}=await db.query("select key,topic from photo_topics where at<now()-interval '7 days'").catch(()=>({rows:[] as any[]}));
 if(!dec.length)return[];
 const want=new Map(dec.map((r:any)=>[String(r.key),String(r.topic)]));
 const {rows}=await upcomingTitles().catch(()=>({rows:[] as any[]}));
 const out:string[]=[];
 for(const r of rows.sort((a:any,b:any)=>Number(b.nopic)-Number(a.nopic))){
  if(out.length>=limit)break;
  const decided=want.get(titleKey(r.title));
  if(!decided)continue;
  const e={title:r.title,desc:String(r.description||""),tags:Array.isArray(r.tags)?r.tags:[],source:r.source,venue:r.venue,ageMax:r.age_max};
  const {topic,kind}=resolvePhotoTopic(e,decided);
  if(kind!=="exact"||!topic)continue;
  const {photo,from}=pickLibraryPhotoWithSource(topic,`${r.title}\n${r.venue||""}`,undefined,by);
  if(!photo)continue;
  if(needsRedecision(topic,from,topicFor(e)))out.push(titleKey(r.title));
 }
 return out;
}

/** Title keys the keywords now place in `topic` but the AI decided otherwise — the migration path
 *  after a topic is added (civic): titles read under the old list never had the chance to pick it.
 *  No age guard: this runs only on an explicit admin call, not on a schedule. */
export async function mismatchedDecisions(topic:string,limit=40):Promise<string[]>{
 if(!TOPICS.some(t=>t.key===topic))return[];
 const known=await decidedTopics();
 const {rows}=await upcomingTitles().catch(()=>({rows:[] as any[]}));
 const out:string[]=[];
 for(const r of rows.sort((a:any,b:any)=>Number(b.nopic)-Number(a.nopic))){
  if(out.length>=limit)break;
  const decided=known.get(titleKey(r.title));
  const keyword=topicFor({title:r.title,desc:String(r.description||""),tags:Array.isArray(r.tags)?r.tags:[],source:r.source,venue:r.venue});
  if(needsTopicRedecision(decided,keyword,topic))out.push(titleKey(r.title));
 }
 return out;
}

// ---- Bounded automatic re-decide (plan §A #12): the scheduled counterpart of the admin phototopics
// re-decide buttons. One pass spends at most ONE AI call (40 titles): stale decisions first (naming a
// topic the list no longer has — they can never serve their own topic's photo), then borrowed-photo
// disagreements from borrowedDecisions. The loop guard the admin route's comment asks for is data,
// not hope: a title whose re-read returns the SAME topic is recorded in photo_topic_settled, and
// unsettledKeys never offers it to the automatic pass again — it can only be re-read by hand from
// admin, or automatically after its decision actually changes (a change clears the mark below).
// borrowedDecisions' own 7-day age guard stays as a second brake.
const settledSchema=()=>db.query("create table if not exists photo_topic_settled(key text primary key,topic text not null,at timestamptz default now())");

/** Which of `keys` a bounded auto re-decide should still read: all of them except the settled ones —
 *  a key is settled when a previous auto re-decide already re-read it and the decision came back as
 *  the very topic recorded in photo_topic_settled; reading it again would return the same answer
 *  and loop forever. A key whose recorded settled topic no longer matches its current decision is
 *  unsettled again (the decision moved, so the old verdict proves nothing). Pure: tests drive it. */
export function unsettledKeys(keys:string[],settled:Map<string,string>,decisions:Map<string,string>):string[]{
 return keys.filter(k=>settled.get(k)!==decisions.get(k));
}

export async function redecideAutoBounded():Promise<{mode:string;redecided:number;settled:number;waiting:number;errors:string[]}>{
 await settledSchema();
 const valid=new Set(TOPICS.map(t=>t.key));
 const {rows:all}=await db.query("select key,topic from photo_topics").catch(()=>({rows:[] as any[]}));
 const stale=all.filter((r:any)=>String(r.topic)!=="none"&&!valid.has(String(r.topic))).map((r:any)=>String(r.key));
 if(stale.length){const r=await redecideKeys(stale);return{mode:"stale",redecided:r.redecided,settled:0,waiting:r.waiting,errors:r.errors}}
 const cands=await borrowedDecisions(40);
 if(!cands.length)return{mode:"borrowed",redecided:0,settled:0,waiting:0,errors:[]};
 const decisions=await decidedTopics();
 const {rows:srows}=await db.query("select key,topic from photo_topic_settled").catch(()=>({rows:[] as any[]}));
 const settled=new Map<string,string>(srows.map((r:any)=>[String(r.key),String(r.topic)]));
 const keys=unsettledKeys(cands,settled,decisions);
 if(!keys.length)return{mode:"borrowed",redecided:0,settled:0,waiting:0,errors:[]};
 const before=new Map(keys.map(k=>[k,decisions.get(k)]));
 const r=await redecideKeys(keys);
 const after=await decidedTopics();
 let settledNow=0;
 for(const k of keys){
  const now=after.get(k);
  if(now&&now===before.get(k)){await db.query("insert into photo_topic_settled(key,topic) values($1,$2) on conflict(key) do update set topic=excluded.topic,at=now()",[k,now]).catch(()=>{});settledNow++}
  else await db.query("delete from photo_topic_settled where key=$1",[k]).catch(()=>{});
 }
 return{mode:"borrowed",redecided:r.redecided,settled:settledNow,waiting:r.waiting,errors:r.errors};
}

/** Fill order for under-filled topics: wanted first (the missing-photo log), then emptiest first —
 *  a brand-new topic with no photos at all (civic, the day it was added) is reached before topping
 *  up a topic that already has most of its photos, so a slow fill run under its time cap still
 *  completes the empty types instead of starving them behind nearly-full ones. Stable in TOPICS
 *  order within ties. Pure, so tests can drive it. */
export function fillOrder(keys:string[],counts:Map<string,number>,wanted:Set<string>):string[]{
 return [...keys].sort((a,b)=>Number(wanted.has(b))-Number(wanted.has(a))||(counts.get(a)||0)-(counts.get(b)||0));
}

/** Topics the missing-photo log says are wanted: the fill plan serves these
 *  first, so a type the gate reported missing gets its photos on the next
 *  ingest instead of waiting behind types that already have some. */
async function wantedTopics():Promise<Set<string>>{
 try{
  await missingSchema();
  const {rows}=await db.query(`select distinct topic from missing_photos where topic<>''`);
  return new Set(rows.map((r:any)=>String(r.topic)));
 }catch{return new Set()}
}

// Whether the event itself names a topic's subject (title + description): a very
// specific photo (chess, LEGO, golf…) only when the event names that subject —
// the reader once put chess pieces on a Pokémon club.
const namedTopic=(e:{title?:string;desc?:string},k:string)=>{const t=TOPICS.find(x=>x.key===k);return!t||t.re.test(`${e.title} ${String(e.desc||"").slice(0,400)}`)};

/** The library topic for an event, or "" when no photo fits well enough to show.
 *  Pure (no I/O): the AI decision (`ai`, from lib/photoTopic) is an input, so tests
 *  can drive it without a database. The AI reader's choice wins; keyword rules are
 *  the fallback until it's read; a specific subject the event itself names beats a
 *  general reading; kids' and seniors' events get their age's version of the topic.
 *  This is the EXACT-topic signal only: "" means neither reading found a real
 *  subject — the keyword rules fell through to the "community" catch-all (no
 *  topic regex matched the event at all) and the AI did not itself choose
 *  "community". An explicit AI choice of "community" still counts (Gemini read
 *  the title and description and chose it), and the age swaps above still rescue
 *  a kids' or seniors' event the readings couldn't classify. "" is not the end
 *  of the story: stockPicture then tries a curated related topic
 *  (resolvePhotoTopic), so a theatre character meet still gets a theatre photo
 *  and a civic meeting still gets a civic one. */
export function pickTopic(e:{title?:string;desc?:string;category?:string;tags?:string[];ageMax?:number|null;source?:string;venue?:string|null},ai:string|undefined):string{
 const byWords=topicFor({...e,venue:e.venue||undefined});
 // …and the other way round: when the event names a specific subject (Pokémon cards), that beats a general reading.
 let topic=SPECIFIC.has(byWords)&&!SPECIFIC.has(ai||"")?byWords:ai&&ai!=="none"&&(!SPECIFIC.has(ai)||namedTopic(e,ai))?ai:byWords;
 if(forSeniors(e)&&SENIOR_SWAP.has(topic)&&(!ai||ai==="none"))topic="seniors";
 else if(forKids(e)&&KID_VERSION[topic])topic=KID_VERSION[topic];
 if(topic==="community"&&ai!=="community")return "";
 return topic;
}

/** The library photo for a title, from a loaded library (`by` maps topic → /img/ URLs).
 *  Pure (no I/O) so the pick can be tested without a database. Deterministic for one event:
 *  the seed is the event's stable identity (title + venue — stockPicture passes both), the
 *  walk goes at most one NEXT hop from the decided topic (the closest related type), and
 *  `avoid` holds only the event's own picture (so a backup never equals the primary). A page
 *  never gets the same photo twice while any photo in the library is still free — a different
 *  photo beats the same photo twice, which the audit flags as a duplicate and which reads as
 *  one event twice. Only when the whole library is already on the page does it repeat the
 *  title's own pick.
 *  The walk is capped at one hop — the weak-match gate: further along the chain the photo
 *  stops being this event's picture (a library program borrowing a baby photo, a health
 *  screening borrowing a concert crowd), so the walk ends there and the event gets no photo
 *  from the walk instead of a wrong one. When the topic and its one related type have no free photo, it
 *  returns "" instead of borrowing from an unrelated type — a Day of the Dead card with a
 *  park path (or dancers) is worse than no photo at all. "" here is not the end of the
 *  story: stockPicture logs the event on the missing-photo list, so its type gets
 *  added on the next ingest. */
 /** Like pickLibraryPhoto, but also says which topic the photo came from, so
 *  the caller can tell an exact-topic photo from a borrowed one (the monthly
 *  missing-photo review needs that distinction). */
export function pickLibraryPhotoWithSource(topic:string,seed:string,avoid:Set<string>|undefined,by:Map<string,string[]>):{photo:string;from:string}{
 const seedHash=hash(seed);
 const pickFrom=(list:string[])=>{for(let k=0;k<list.length;k++){const c=list[(seedHash+k)%list.length];if(!avoid?.has(c))return c}return ""};
 const seen=new Set<string>();let t=topic;
 for(let i=0;i<2;i++){
  if(seen.has(t))break;seen.add(t);
  const p=pickFrom(by.get(t)||[]);if(p)return{photo:p,from:t};
  const nt=NEXT[t];if(!nt)break;t=nt;
 }
 // No free photo in the topic or any related type: nothing, not a random topic's photo.
 const l=by.get(topic)||[];
 return{photo:l.length?l[seedHash%l.length]:"",from:topic};
}

export function pickLibraryPhoto(topic:string,seed:string,avoid:Set<string>|undefined,by:Map<string,string[]>):string{
 return pickLibraryPhotoWithSource(topic,seed,avoid,by).photo;
}

/** The last-resort photo for an event no reading could classify (Fix C, Dec 22,
 *  2026): a community-gathering photo. Only the community topic's own photos —
 *  never a NEXT borrow from another topic — so the picture is the honest
 *  generic, not a random one. Deterministic for one event (same seed rule as
 *  the library pick) and respects `avoid`. "" only when the community topic
 *  itself has no photo yet. */
function pickCommunityPhoto(seed:string,avoid:Set<string>|undefined,by:Map<string,string[]>):string{
 const list=by.get("community")||[];
 for(let k=0;k<list.length;k++){const c=list[(hash(seed)+k)%list.length];if(!avoid?.has(c))return c}
 return "";
}

// Busy event types (many storytimes on one day) get more photos so neighboring cards don't repeat.
// Markets and food events are the same kind of busy: a weekly market and a brunch land on the same
// Sunday list, so they get the doubled library too.
const BIG=new Set(["storytime","baby","library","kids","workshop","crafts","kidsart","discussion","reading","tech","stem","games","seniors","language","community","food","farmersmarket","market"]);
const want=(k:string,per:number)=>BIG.has(k)?per*2:per;
/** Photos per event type in the substitute library (busy types get double). */
export const LIBRARY_PER_TOPIC=12;
/** The fill target for a topic at the default size: 12, or 24 for busy types. */
export const libraryTarget=(k:string)=>want(k,LIBRARY_PER_TOPIC);
/** Fill the library: up to `max` topics per call that have fewer than `per` photos. */
export async function buildLibrary(max=20,per=LIBRARY_PER_TOPIC){
 const key=process.env.PIXABAY_API_KEY;if(!key)return{ok:false,error:"PIXABAY_API_KEY not set"};
 const by=await library(),done:string[]=[],fails:string[]=[];let added=0;
 const started=Date.now();
 // Types the missing-photo log says are wanted go first: a type the gate
 // reported missing gets its photos on this run instead of waiting behind
 // types that already have some. Within that, emptiest first (fillOrder), so
 // a new empty type is completed before nearly-full types are topped up.
 const wanted=await wantedTopics();
 const counts=new Map(TOPICS.map(t=>[t.key,by.get(t.key)?.length||0]));
 const cands=TOPICS.filter(t=>(counts.get(t.key)||0)<want(t.key,per));
 const ordered=fillOrder(cands.map(t=>t.key),counts,wanted).map(k=>TOPICS.find(t=>t.key===k)!);
 for(const t of ordered.slice(0,max)){
  if(Date.now()-started>200e3)break;   // stay inside one request's time; the next call continues
  const u=new URL("https://pixabay.com/api/");
  for(const [k,v] of Object.entries({key,q:t.q,image_type:"photo",orientation:"horizontal",safesearch:"true",per_page:"60",min_width:"1000",order:"popular"}))u.searchParams.set(k,v);
  const d:any=await fetch(u.toString(),{signal:AbortSignal.timeout(20000)}).then(r=>r.json()).catch(()=>null);
  const have=new Set((by.get(t.key)||[]).length?(await db.query("select photo_id from stock_photos where topic=$1",[t.key])).rows.map((r:any)=>Number(r.photo_id)):[]);
  // Photos the recheck already dropped are never fetched again (the plan already skips them; this fill path didn't).
  const rejected=new Set((await db.query("select photo_id from stock_rejected").catch(()=>({rows:[]}))).rows.map((r:any)=>Number(r.photo_id)));
  const hits=(d?.hits||[]).filter((h:any)=>h.webformatURL&&h.imageWidth>=h.imageHeight*1.2&&t.must.test(String(h.tags||""))&&!NEVER.test(String(h.tags||""))&&!have.has(Number(h.id))&&!rejected.has(Number(h.id))).slice(0,want(t.key,per)-have.size);   // top up toward the topic's target (24 for busy types), not just `per`
  for(const h of hits){
   // The 960px version (enough for cards and pages); the full-size link as a fallback.
   // Pixabay's image server allows a slow pace: one download every ~1.5 s, and a pause when it says "too many".
   let img:string|undefined;
   for(let attempt=0;attempt<3&&!img;attempt++){
    await new Promise(r=>setTimeout(r,attempt?8000:1500));
    img=await storeImage(String(h.webformatURL||"").replace("_640","_960"),`pixabay-${h.id}`);
    if(!img&&!/429/.test(images.lastStoreError))break;
   }
   if(!img)fails.push(images.lastStoreError);
   if(img){await db.query("insert into stock_photos(topic,photo_id,image) values($1,$2,$3) on conflict do nothing",[t.key,h.id,img]);added++}
  }
  done.push(`${t.key}:${hits.length}`);
 }
 cache=null;
 return{ok:true,added,failed:fails.length,why:[...new Set(fails)].slice(0,5),topics:done};
}

/** For the GitHub job: which photos to fetch next (Pixabay search done here, with our key). */
export async function libraryPlan(max=60,per=LIBRARY_PER_TOPIC,part=0,of=1){
 const key=process.env.PIXABAY_API_KEY;if(!key)return{ok:false,error:"PIXABAY_API_KEY not set",items:[]};
 await schema();
 const have=new Map<string,Set<number>>();
 for(const r of (await db.query("select topic,photo_id from stock_photos").catch(()=>({rows:[]}))).rows){const x=have.get(r.topic)||new Set();x.add(Number(r.photo_id));have.set(r.topic,x)}
 const items:{topic:string;id:number;url:string;alt:string}[]=[];
 const rejected=new Set((await db.query("select photo_id from stock_rejected").catch(()=>({rows:[]}))).rows.map((r:any)=>Number(r.photo_id)));
  // Several jobs can split the work (each fetches every of-th missing type).
 // Types the missing-photo log says are wanted go first (see buildLibrary).
 const wanted=await wantedTopics();
 const counts=new Map(TOPICS.map(t=>[t.key,have.get(t.key)?.size||0]));
 const cands=TOPICS.filter(t=>(counts.get(t.key)||0)<want(t.key,per));
 const ordered=fillOrder(cands.map(t=>t.key),counts,wanted).map(k=>TOPICS.find(t=>t.key===k)!);
 for(const t of ordered.filter((_,i)=>i%of===part).slice(0,max)){
  const u=new URL("https://pixabay.com/api/");
  for(const [k,v] of Object.entries({key,q:t.q,image_type:"photo",orientation:"horizontal",safesearch:"true",per_page:"60",min_width:"1000",order:"popular"}))u.searchParams.set(k,v);
  const d:any=await fetch(u.toString(),{signal:AbortSignal.timeout(20000)}).then(r=>r.json()).catch(()=>null);
  const got=have.get(t.key)||new Set<number>();
  for(const h of (d?.hits||[]).filter((h:any)=>h.webformatURL&&h.imageWidth>=h.imageHeight*1.2&&t.must.test(String(h.tags||""))&&!NEVER.test(String(h.tags||""))&&!got.has(Number(h.id))&&!rejected.has(Number(h.id))).slice(0,want(t.key,per)-got.size))
   items.push({topic:t.key,id:Number(h.id),url:h.largeImageURL||h.webformatURL,alt:h.webformatURL});
 }
 return{ok:true,items};
}

/** For the GitHub job: save one downloaded photo into the library. */
export async function libraryPut(topic:string,id:number,data:Buffer){
 if(!TOPICS.some(t=>t.key===topic)||!Number.isFinite(id)||data.length<2000)return{ok:false};
 const {saveImageData}=await import("./images");
 const img=await saveImageData(data,`pixabay-${id}`,`pixabay:${id}`);
 if(!img)return{ok:false};
 await schema();
 await db.query("insert into stock_photos(topic,photo_id,image) values($1,$2,$3) on conflict do nothing",[topic,id,img]);
 cache=null;return{ok:true,image:img};
}

/** A photo's Pixabay tags fail the current filter when they carry a NEVER word, or don't name its topic's
 *  subject. Empty tags pass: Pixabay sometimes returns none, and a missing record is not proof the photo is bad. */
export function tagsViolate(tags:string,must?:RegExp){return !!tags&&(NEVER.test(tags)||!!(must&&!must.test(tags)))}

/** Re-check library photos against Pixabay's current tags and drop the ones the filter now refuses — so a
 *  tightened filter also clears photos already in use. Photos are checked stalest-first; each run covers
 *  `limit` of them, so the daily cleanup converges over the whole library instead of doing it all at once
 *  (Pixabay allows 100 lookups a minute). Dropped photos are recorded in stock_rejected so no fill path
 *  fetches them again. Cards re-pick automatically: the photo is chosen from the library at read time. */
export async function recheckLibrary(opts:{limit?:number;maxMs?:number;topic?:string}={}){
 const key=process.env.PIXABAY_API_KEY;if(!key)return{ok:false,error:"PIXABAY_API_KEY not set"};
 await db.query("create table if not exists stock_rejected(photo_id bigint primary key)");
 await db.query("create table if not exists stock_checked(photo_id bigint primary key,checked_at timestamptz default now())");
 const limit=opts.limit??60,maxMs=opts.maxMs??240e3;
 const dropped:string[]=[];
 // Photos removed by hand: drop them outright (no Pixabay lookup needed) and record the rejection.
 for(const r of (await db.query(`select topic,photo_id from stock_photos where photo_id=any($1)`,[[...REJECTED_PHOTO_IDS]]).catch(()=>({rows:[]}))).rows){
  await db.query("insert into stock_rejected values($1) on conflict do nothing",[r.photo_id]);
  await db.query("delete from stock_photos where topic=$1 and photo_id=$2",[r.topic,r.photo_id]);dropped.push(`${r.topic}:${r.photo_id} (removed by hand)`);
 }
 const rows=(await db.query(`select s.topic,s.photo_id from stock_photos s left join stock_checked c on c.photo_id=s.photo_id where ($1::text is null or s.topic=$1) order by c.checked_at nulls first,c.checked_at limit $2`,[opts.topic||null,limit])).rows;
 const t0=Date.now();let checked=0;
 for(const r of rows){
  if(Date.now()-t0>maxMs)break;
  const d:any=await fetch(`https://pixabay.com/api/?key=${key}&id=${r.photo_id}`,{signal:AbortSignal.timeout(15000)}).then(x=>x.json()).catch(()=>null);
  checked++;
  const tags=String(d?.hits?.[0]?.tags||"");
  const must=TOPICS.find(t=>t.key===r.topic)?.must;
  if(tagsViolate(tags,must)){
   await db.query("insert into stock_rejected values($1) on conflict do nothing",[r.photo_id]);
   await db.query("delete from stock_photos where topic=$1 and photo_id=$2",[r.topic,r.photo_id]);dropped.push(`${r.topic}:${r.photo_id} (${tags})`);
  }else await db.query("insert into stock_checked values($1) on conflict(photo_id) do update set checked_at=now()",[r.photo_id]);
  await new Promise(z=>setTimeout(z,650));   // Pixabay allows 100 requests a minute
 }
 const left=Number((await db.query(`select count(*)::int as n from stock_photos s left join stock_checked c on c.photo_id=s.photo_id where c.checked_at is null or c.checked_at<now()-interval '1 day'`).catch(()=>({rows:[{n:0}]}))).rows[0]?.n||0);
 return{ok:true,checked,left,dropped};
}
