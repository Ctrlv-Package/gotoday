// fetch with a couple of retries for transient failures (connection resets, timeouts, 429/5xx),
// and error messages that say what actually went wrong instead of just "fetch failed".
/** timeoutMs: per try (default 20 s). Whole-calendar feeds (library iCal files of 2–3 MB) need longer. */
export async function fetchRetry(url:string,init:RequestInit={},tries=3,timeoutMs=20000):Promise<Response>{
 let last:unknown;
 for(let i=0;i<tries;i++){
  try{
   const r=await fetch(url,{...init,signal:AbortSignal.timeout(timeoutMs)});
   if((r.status===429||r.status>=500)&&i<tries-1){await sleep(1500*(i+1));continue}
   return r;
  }catch(e){last=e;if(i<tries-1)await sleep(1500*(i+1))}
 }
 const e:any=last,cause=e?.cause?.code||e?.cause?.message||e?.name||"";
 throw new Error(`Network error fetching ${new URL(url).host}${cause?` (${cause})`:""}`);
}
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));

/** Fetch a URL as text with a hard size cap: the reader aborts once more than maxBytes arrive,
 *  so a runaway feed (a 35 MB calendar is expected here; a 500 MB one is not) can't OOM the run.
 *  Retries 429/5xx like fetchRetry; a feed over the cap is final (it won't shrink on retry). */
export async function fetchTextBounded(url:string,{maxBytes=64*1024*1024,timeoutMs=60000,tries=3}:{maxBytes?:number;timeoutMs?:number;tries?:number}={}):Promise<string>{
 const host=new URL(url).host,capMB=Math.round(maxBytes/1048576);
 let last:unknown;
 for(let i=0;i<tries;i++){
  let r:Response;
  try{
   r=await fetch(url,{headers:{"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",Accept:"text/calendar,*/*"},cache:"no-store",signal:AbortSignal.timeout(timeoutMs)});
  }catch(e){last=e;if(i<tries-1){await sleep(1500*(i+1));continue}const c:any=(e as any)?.cause?.code||(e as any)?.cause?.message||(e as any)?.name||"";throw new Error(`Network error fetching ${host}${c?` (${c})`:""}`)}
  if((r.status===429||r.status>=500)&&i<tries-1){await r.text().catch(()=>{});await sleep(1500*(i+1));continue}
  if(!r.ok)throw new Error(`HTTP ${r.status} from ${host}`);
  const len=Number(r.headers.get("content-length")||0);
  if(len>maxBytes)throw new Error(`Feed too large: ${Math.round(len/1048576)} MB exceeds the ${capMB} MB cap`);
  if(!r.body)return await r.text();
  // Stream with a running total: a missing or lying content-length can't sneak a giant body through.
  const reader=r.body.getReader(),chunks:Uint8Array[]=[];let total=0;
  for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;
   if(total>maxBytes){await reader.cancel().catch(()=>{});throw new Error(`Feed too large: over the ${capMB} MB cap`)}chunks.push(value)}
  const buf=new Uint8Array(total);let off=0;for(const c of chunks){buf.set(c,off);off+=c.byteLength}
  return new TextDecoder().decode(buf);
 }
 throw last;
}
