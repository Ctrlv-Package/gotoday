import {db} from "./db";
import {storeImage} from "./images";
import * as images from "./images";
import {TOPICS, NEVER, REJECTED_PHOTO_IDS, type Topic} from "./stockPhotoData";
export {TOPICS};
import {decidedTopics,titleKey} from "./photoTopic";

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
 pets:"animals",animals:"nature",cars:"festival",history:"culture",culture:"festival",health:"community",seniors:"community",teens:"community",career:"community",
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

/** The library photo for an event with no picture ("" if the library isn't built yet).
 *  `avoid`: the event's own picture only — so a backup never equals the primary. Never a
 *  page's used photos: the pick is a pure function of the event (title + venue), so the feed
 *  card, the detail page and /me all resolve the same photo for the same event. Two events
 *  with the same title at different venues seed differently by construction, so a day's list
 *  does not show one photo on two different events; the same title at the same venue is one
 *  recurring event and keeps one photo on every date. */
export async function stockPicture(e:{title:string;desc?:string;category?:string;tags?:string[];ageMax?:number|null;source?:string;venue?:string|null},avoid?:Set<string>):Promise<string>{
 const by=await library();
 // The AI reader's choice for this title (lib/photoTopic) wins; keyword rules are the fallback until it's read.
 const ai=(await decidedTopics().catch(()=>new Map<string,string>())).get(titleKey(e.title));
 const topic=pickTopic(e,ai);
 if(!topic)return "";
 // A named subject with no photo in the library gets nothing, not a borrowed photo
 // from an unrelated type: a Day of the Dead card with a park path (or dancers) is
 // worse than no photo at all — the card then shows its "photo coming" note instead.
 if(SPECIFIC.has(topic)&&!(by.get(topic)||[]).length)return "";
 return pickLibraryPhoto(topic,`${e.title}\n${e.venue||""}`,avoid,by);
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
 *  The weak-match gate: when neither reading found a real subject — the keyword
 *  rules fell through to the "community" catch-all (no topic regex matched the
 *  event at all) and the AI did not itself choose "community" — the event gets no
 *  library photo. A generic crowd shot is not this event's picture; no photo beats
 *  a wrong photo, and the card shows its "photo coming" note instead. An explicit
 *  AI choice of "community" still counts (Gemini read the title and description
 *  and chose it), and the age swaps above still rescue a kids' or seniors' event
 *  the readings couldn't classify. */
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
 *  instead of a wrong one. When the topic and its one related type have no free photo, it
 *  returns "" instead of borrowing from an unrelated type — a Day of the Dead card with a
 *  park path (or dancers) is worse than no photo at all. */
export function pickLibraryPhoto(topic:string,seed:string,avoid:Set<string>|undefined,by:Map<string,string[]>):string{
 const seedHash=hash(seed);
 const pickFrom=(list:string[])=>{for(let k=0;k<list.length;k++){const c=list[(seedHash+k)%list.length];if(!avoid?.has(c))return c}return ""};
 const seen=new Set<string>();let t=topic;
 for(let i=0;i<2;i++){
  if(seen.has(t))break;seen.add(t);
  const p=pickFrom(by.get(t)||[]);if(p)return p;
  const nt=NEXT[t];if(!nt)break;t=nt;
 }
 // No free photo in the topic or any related type: nothing, not a random topic's photo.
 const l=by.get(topic)||[];
 return l.length?l[seedHash%l.length]:"";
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
 for(const t of TOPICS.filter(t=>(by.get(t.key)?.length||0)<want(t.key,per)).slice(0,max)){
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
 for(const t of TOPICS.filter(t=>(have.get(t.key)?.size||0)<want(t.key,per)).filter((_,i)=>i%of===part).slice(0,max)){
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
