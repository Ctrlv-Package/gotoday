// A short memory for /api/events (Dec 31, 2026). A listing request runs the whole
// dedup/picture pipeline (up to 2,500 rows fetched, distances worked out per row,
// copies merged, photos picked per card, plus several extra queries) — and since the
// move off Vercel there is no edge cache in front of the box, so every search paid
// that full price again (~3s while ingestion was running, ~1.5s quiet). The route
// now keeps each finished answer for a minute: the same search inside the minute is
// served from memory, and a "Happening now" flag can be at most a minute stale
// (the old Vercel cache this replaces held answers for ten).
//
// Why this can never hand one person's state to another: the /api/events response is
// the same bytes for every visitor. The route never reads the session — the counts
// it carries are totals across everyone (how many people saved an event), never the
// requesting person's own state; your saves, loves and votes load separately
// through /api/me and the page merges them in. So the whole body is cacheable under
// its query string. If per-user fields ever join this payload, this cache must go,
// or be keyed by user — the tests pin the key to every parameter that shapes the
// answer, so two different searches never share an entry.

export const EVENTS_CACHE_TTL_MS=60_000;
export const EVENTS_CACHE_MAX_ENTRIES=200;

/** The cache key: every query parameter, sorted by name then value, so the same
 *  search always lands on the same key whatever order the browser sent the
 *  parameters in — and a different search (another ZIP, day, radius, keyword…)
 *  never shares one. */
export function eventsCacheKey(params:URLSearchParams):string{
 const pairs:[string,string][]=[];
 params.forEach((v,k)=>{pairs.push([k,v])});
 pairs.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:a[1]<b[1]?-1:a[1]>b[1]?1:0);
 return pairs.map(([k,v])=>`${k}=${v}`).join("&");
}

type Entry={at:number;body:unknown};
const store=new Map<string,Entry>();

/** A cached answer, or null when there is none or it has aged out. A hit refreshes
 *  the entry's place in line, so searches people keep making stay cached while
 *  one-off searches age out under the size cap. */
export function eventsCacheGet(key:string,now:number=Date.now()):unknown{
 const e=store.get(key);
 if(!e)return null;
 if(now-e.at>=EVENTS_CACHE_TTL_MS){store.delete(key);return null}
 store.delete(key);store.set(key,e);
 return e.body;
}

export function eventsCacheSet(key:string,body:unknown,now:number=Date.now()):void{
 store.delete(key);
 store.set(key,{at:now,body});
 while(store.size>EVENTS_CACHE_MAX_ENTRIES){
  const oldest=store.keys().next().value as string|undefined;
  if(oldest===undefined)break;
  store.delete(oldest);
 }
}

export function eventsCacheClear():void{store.clear()}
