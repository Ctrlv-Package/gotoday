// Detects which event-calendar product a city / county / library website uses and prints ready-to-save
// GoToday source configs.
//
//   npx tsx scripts/discover-sources.ts "Coral Springs, FL=https://www.coralsprings.gov" https://www.orlando.gov ...
//
// Each argument is a URL, optionally prefixed with "City, ST=" to fill in the city.
// Or a candidates file (DISCOVER_FILE) with lines "Name | City, ST | https://site | region".
// With SAVE=1 (+ GOTODAY_URL, INGESTION_SECRET), confirmed sources are saved to GoToday: tested from
// the site first; if the site can't reach them (firewall), saved as remote (fetched by the GitHub job).
// Every candidate with a config is also pre-tested (test + dryRun: the site's own fetcher runs the
// next 14 days, nothing is saved), so the results arrive with pass/fail per candidate; tested-OK
// candidates that weren't auto-saved are listed ready to add — the human step stays the one save.
// Set USE_BROWSER=1 to fetch through headless Chrome (for sites that block plain HTTP clients).
import {appendFileSync,readFileSync} from "node:fs";
import {installBrowserFetch,closeBrowserFetch} from "./browser-fetch";

type Cand={name?:string;city:string;url:string;region?:string;tz?:string};
type Found={input:string;platform:string;confidence:"confirmed"|"likely";config?:any;note:string;tested?:{pass:boolean|null;count?:number;note:string}};
const UA={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36","Accept":"text/html,application/xhtml+xml,*/*"};
const get=async(url:string)=>{try{const r=await fetch(url,{headers:UA,signal:AbortSignal.timeout(25000)});return{status:r.status,text:r.ok?await r.text():""}}catch(e:any){return{status:0,text:"",error:String(e?.message||e)}}};
const titleName=(html:string,host:string)=>(html.match(/<title>([^<|–-]+)/i)?.[1]||host).trim();

async function probe(c:Cand):Promise<Found[]>{
 const arg=c.name||c.url,city=c.city,url=c.url;
 const origin=new URL(url).origin,host=new URL(url).host.replace(/^www\./,"");
 const home=await get(url),html=home.text,out:Found[]=[];
 if(!html)return[{input:arg,platform:"unreachable",confidence:"likely",note:`HTTP ${home.status||"error"} ${(home as any).error||""}`}];
 const name=c.name||titleName(html,host);
 // The site's own Instagram (footer/header link): towns, libraries, parks and downtowns post weekend and holiday events
 // there that never reach their calendars. Saved as an Instagram source for the same area.
 const igHandles=[...new Set([...html.matchAll(/instagram\.com\/([A-Za-z0-9_.]{3,30})\/?["'?#]/g)].map(m=>m[1].toLowerCase()).filter(h=>!/^(p|reel|reels|explore|accounts|stories|tv|instagram|direct|about|legal|developer|share)$/.test(h)&&!/\.(com|org|net|gov)$/.test(h)))].slice(0,2);
 const igFound:Found[]=[];
 for(const h of igHandles)igFound.push({input:arg,platform:"instagram",confidence:"confirmed",note:`@${h}`,config:{name:`${name.replace(/\s*[|–-].*$/,"").trim()} · Instagram`,platform:"instagram",params:{username:h,city,venue:name.replace(/\s*[|–-].*$/,"").trim()},source_type:"venue",url:`https://www.instagram.com/${h}/`,priority:80}});
 if(process.env.IG_SCAN==="1")return igFound;   // Instagram-only pass over sites that are already sources

 // Library calendar products, looked for on the home page and then on its Events/Calendar page (a library home page
 // often links "Events" without naming the product; e.g. bpl.org → bpl.bibliocommons.com only on /events).
 const libs=async(h:string,commPage:string)=>{const origin=new URL(commPage).origin,host=new URL(commPage).host.replace(/^www\./,"");
 // Communico (libraries)
 // On a library's own domain (events.dekalblibrary.org) the page names its Communico client instead of linking libnet.info.
 const commOwn=/libnet\.info|communico/i.test(h)?(h.match(/<meta[^>]+name="client"[^>]+content="([a-z0-9_-]+)"/i)?.[1]||h.match(/\bclient\s*:\s*['"]([a-z0-9_-]+)['"]/i)?.[1]||h.match(/libnet\.info\/[^"'\s]*?\/(?:editor|events)\/([a-z0-9_-]+)\//i)?.[1]):undefined;
 const comm=h.match(/https?:\/\/([a-z0-9-]+)\.libnet\.info/i)?.[1]&&!commOwn?h.match(/https?:\/\/([a-z0-9-]+)\.libnet\.info/i)?.[1]:commOwn;
 const commReq=`/eeventcaldata?event_type=0&req=${encodeURIComponent(JSON.stringify({private:false,date:new Date().toISOString().slice(0,10),days:3,locations:[],ages:[],types:[]}))}`;
 // The feed lives on the library's own domain (events.dekalblibrary.org) or on <client>.libnet.info: try both.
 let commBase=commOwn&&!/libnet\.info$/.test(host)?origin:comm?`https://${comm}.libnet.info`:"";
 if(comm&&commBase===origin){const t=await get(origin+commReq);if(!(()=>{try{return JSON.parse(t.text).length}catch{return 0}})())commBase=`https://${comm}.libnet.info`}
 if(comm){const t=await get(`${commBase}${commReq}`);
  const n=(()=>{try{return JSON.parse(t.text).length}catch{return 0}})();
  out.push({input:arg,platform:"communico",confidence:n?"confirmed":"likely",note:`${n} events in next 3 days`,config:{name,platform:"communico",params:{client:comm,...(commBase.endsWith("libnet.info")?{}:{baseUrl:commBase}),defaultVenue:name,defaultCity:city||undefined},source_type:"official-county",url:`${commBase}/events`}})}

 // BiblioCommons (libraries)
 // The library's own BiblioCommons name, not a shared CDN host (cdn-nerf, cor-liv-cdn-static, gateway…).
 const bib=(host.endsWith(".bibliocommons.com")?host.split(".")[0]:"")||[...h.matchAll(/https?:\/\/([a-z0-9-]+)\.bibliocommons\.com/gi)].map(m=>m[1].toLowerCase()).find(x=>!/^(cdn|cor-|static|gateway|www|api|assets?|media|images?)/.test(x)&&!/cdn|static/.test(x));
 if(bib){const t=await get(`https://gateway.bibliocommons.com/v2/libraries/${bib}/events?limit=1`);
  const n=(()=>{try{return JSON.parse(t.text)?.events?.pagination?.count||0}catch{return 0}})();
  out.push({input:arg,platform:"bibliocommons",confidence:n?"confirmed":"likely",note:`${n} upcoming events`,config:{name,platform:"bibliocommons",params:{library:bib,defaultCity:city||"",state:city.split(",")[1]?.trim()},source_type:"official-county",url:`https://${bib}.bibliocommons.com/v2/events`}})}

 // LibCal (Springshare) — detected, adapter not built yet
 // Springshare sites (LibGuides/LibApps) usually have a LibCal calendar under the same name even when the home page doesn't link it.
 const lcName=(re:RegExp)=>[...h.matchAll(re)].map(m=>m[1].toLowerCase()).find(x=>!/^(static|assets?|cdn|www|api|libapps|lib\d*|login)\b|static|assets/.test(x));
 const libcal=(host.endsWith(".libcal.com")?host.split(".")[0]:"")||lcName(/https?:\/\/([a-z0-9-]+)\.libcal\.com/gi)||lcName(/https?:\/\/([a-z0-9-]+)\.libapps\.com/gi);
 // LibCal on a library's own domain: links like https://calendar.libraryweb.org/calendar/RPL/?cid=4901
 const lcOwn=!libcal?(h.match(/https?:\/\/([a-z0-9.-]+)\/calendar\/[A-Za-z0-9_-]+\/?\?cid=(\d+)/i)
  ||(/springshare|libcal/i.test(h)?((m)=>m?[m[0],host,m[1]]:null)(h.match(/[?&;]cid=(\d{2,})/)):null)):null;   // the page itself is LibCal (calendar.buckslib.org)
 if(lcOwn){const t=await get(`https://${lcOwn[1]}/ajax/calendar/list?c=${lcOwn[2]}&date=0000-00-00&perpage=1&page=1&audience=&cats=&camps=&inc=0`);
  const n=(()=>{try{return Number(JSON.parse(t.text)?.total_results)||0}catch{return 0}})();
  if(n)out.push({input:arg,platform:"libcal",confidence:"confirmed",note:`${n} upcoming events (LibCal at ${lcOwn[1]})`,config:{name,platform:"libcal",params:{site:lcOwn[1],calendarId:Number(lcOwn[2]),defaultVenue:name,defaultCity:city||undefined},source_type:"official-city",url:`https://${lcOwn[1]}/calendar?cid=${lcOwn[2]}`}})}
 if(libcal){const t=await get(`https://${libcal}.libcal.com/ajax/calendar/list?c=-1&date=0000-00-00&perpage=1&page=1&audience=&cats=&camps=&inc=0`);
  const n=(()=>{try{return Number(JSON.parse(t.text)?.total_results)||0}catch{return 0}})();
  out.push({input:arg,platform:"libcal",confidence:n?"confirmed":"likely",note:`${n} upcoming events`,config:{name,platform:"libcal",params:{site:libcal,defaultVenue:name,defaultCity:city||undefined},source_type:"official-city",url:`https://${libcal}.libcal.com/calendar`}})}

 };
 await libs(html,url);
 // Events pages linked from the home page, best first: a separate events./calendar. site (events.chesapeakelibrary.org,
 // calendar.buckslib.org) usually is the calendar product itself.
 const evPages=(h:string)=>{const ls=[...h.matchAll(/href="([^"#]*?)(?:#[^"]*)?"/gi)].map(x=>x[1]).filter(x=>x&&!/\.(pdf|jpg|png|css|js)$/i.test(x))
   .map(x=>{try{return new URL(x,origin)}catch{return null}}).filter((u):u is URL=>!!u&&/^https?:$/.test(u.protocol));
  const sub=ls.filter(u=>/^(events?|calendar|programs)\./i.test(u.hostname)&&u.hostname.split(".").slice(-2).join(".")===new URL(origin).hostname.split(".").slice(-2).join("."));
  const path=ls.filter(u=>/(\/events?|\/calendar|event-calendar|community-calendar|programs)/i.test(u.pathname));
  return [...new Set([...sub,...path].map(u=>u.toString()))].filter(u=>u!==url).slice(0,2)};
 if(!out.length)for(const ev of evPages(html)){if(out.length)break;const eh=(await get(ev)).text;if(eh)await libs(eh,ev)}

 // CivicPlus / CivicEngage: calendar RSS feed
 {const t=await get(`${origin}/RSSFeed.aspx?ModID=58&CID=All-calendar.xml`),items=(t.text.match(/<item\b/gi)||[]).length;
  if(items||/civicplus|CivicEngage|\/RSSFeed\.aspx|\/Calendar\.aspx\?(EID|CID)=/i.test(html))out.push({input:arg,platform:"civicplus",confidence:items?"confirmed":"likely",note:`${items} items in calendar RSS`,config:{name,platform:"civicplus",params:{site:origin,city},url:`${origin}/Calendar.aspx`}})}

 // Granicus govAccess: /Home/Components/Calendar event links, vi-events-tiles lists
 if(/\/Home\/Components\/Calendar|vi-events-tiles|govAccess/i.test(html)){
  const pages=[...new Set([...html.matchAll(/href="(\/[^"#?]*(?:event|calendar)[^"#?]*)"/gi)].map(x=>x[1]).filter(h=>!/Components\/Calendar\/Event|\.(pdf|jpg|png)$/i.test(h)))].slice(0,6);
  out.push({input:arg,platform:"govaccess",confidence:"likely",note:`candidate pages: ${pages.join(" , ")||"(open the site's Events page and use its path)"} — set tilePages to the page with event tiles, calendarPaths to the month grid`,
   config:{name,platform:"govaccess",params:{site:origin,city,tilePages:pages.filter(p=>/event/i.test(p)).slice(0,1),calendarPaths:pages.filter(p=>/calendar/i.test(p)).slice(0,1)},url:origin+(pages[0]||"")}})}

 // Granicus OpenCities
 if(/OpenCities/i.test(html)){
  const list=[...new Set([...html.matchAll(/href="([^"]*(?:Event[s]?-?Calendar|Events-directory|\/Events)(?:["?\/])?[^"]*)"/gi)].map(x=>x[1]).filter(h=>!/\/-|\.(pdf|jpg|png)$/i.test(h)))][0];
  // The list page itself, not one event or a meeting under it: cut the link after its first Events/Calendar folder
  // ("/Events-directory/2026-Events/Spooktacular" → "/Events-directory").
  const listUrl=(()=>{if(!list)return"";try{const u=new URL(list.replace(/["'].*$/,""),origin);const segs=u.pathname.split("/").filter(Boolean);let i=-1;segs.forEach((x,k)=>{if(/event|calendar/i.test(x)&&(i<0||k===i+1))i=k});if(i<0)return"";u.pathname="/"+segs.slice(0,i+1).join("/");u.search="";return u.toString()}catch{return""}})();
  if(listUrl){out.push({input:arg,platform:"opencities",confidence:"confirmed",note:`event list ${listUrl} (OpenCities; read by the GitHub job)`,config:{name,platform:"opencities",remote:true,params:{listUrl,city},url:listUrl}})}
  else out.push({input:arg,platform:"opencities",confidence:"likely",note:`event list ${list||"(find the Events page)"}; OpenCities sites usually block cloud servers, so save with remote:true`,
   config:{name,platform:"opencities",remote:true,params:{listUrl:list?new URL(list,origin).toString():"",city},url:list?new URL(list,origin).toString():origin}})}

 // Apptegy Thrillshare
 const org=html.match(/thrillshare[^"']*\/o\/(\d+)|"organization_id"\s*:\s*(\d+)|secondary_org=(\d+)/i);
 if(/thrillshare|apptegy/i.test(html))out.push({input:arg,platform:"thrillshare",confidence:org?"confirmed":"likely",note:org?`org ${org[1]||org[2]||org[3]}`:"find orgId in the Events page network requests (…/api/v4/o/<orgId>/cms/events)",
  config:{name,platform:"thrillshare",params:{orgId:org?Number(org[1]||org[2]||org[3]):null,city,site:origin},url:`${origin}/events`}});

 // Generic products (any city, museum, downtown group): look on the home page and its Events/Calendar page.
 if(!out.length){
  const evUrl=evPages(html)[0]||"";
  const evHtml=evUrl?(await get(evUrl)).text:"";const both=html+"\n"+evHtml;
  // Finalsite (many school districts and private schools): a calendar element names its calendars (data-calendar-ids)
  // and the site publishes them as iCal at /fs/calendar-manager/events.ics.
  {const ids=both.match(/data-calendar-ids="([\d,]+)"/i)?.[1];
   if(ids&&/finalsite/i.test(both)){const base=/data-calendar-ids/i.test(evHtml)&&evUrl?new URL(evUrl).origin:origin;
    const u=`${base}/fs/calendar-manager/events.ics?${ids.split(",").map(i=>`calendar_ids[]=${i}`).join("&")}`,t=await get(u);const n=(String(t.text).match(/BEGIN:VEVENT/g)||[]).length;
    if(n)out.push({input:arg,platform:"ical",confidence:"confirmed",note:`${n} events (Finalsite iCal)`,config:{name,platform:"ical",params:{url:u,city},source_type:"official-county",url:evUrl||origin}})}}
  // LibraryMarket "LibraryCalendar" (many public libraries: *.librarycalendar.com), which publishes an iCal feed.
  {const lc=/\.(librarycalendar|librarymarket)\.com$/.test(new URL(origin).hostname)?origin:both.match(/https?:\/\/[a-z0-9-]+\.(?:librarycalendar|librarymarket)\.com/i)?.[0];
   if(lc){const u=`${lc}/events/feed/ical`,t=await get(u);const n=(String(t.text).match(/BEGIN:VEVENT/g)||[]).length;
    if(n)out.push({input:arg,platform:"ical",confidence:"confirmed",note:`${n} events (LibraryCalendar iCal)`,config:{name,platform:"ical",params:{url:u,city},source_type:"official-county",url:`${lc}/events/month`}})}}
  // Assabet Interactive library calendars (<name>.assabetinteractive.com) and LibraryCalendar run on the library's own
  // Drupal site (/modules/custom/library_calendar/): both publish an iCal feed.
  if(!out.length){const as=both.match(/https?:\/\/([a-z0-9-]+)\.assabetinteractive\.com/i)?.[1];
   const lcSelf=/\/modules\/custom\/library_calendar\//i.test(evHtml)&&evUrl?new URL(evUrl).origin:/\/modules\/custom\/library_calendar\//i.test(html)?origin:"";
   for(const [u,what] of [[as?`https://${as}.assabetinteractive.com/calendar/upcoming-events.ics`:"","Assabet iCal"],[lcSelf?`${lcSelf}/events/feed/ical`:"","LibraryCalendar iCal"]] as [string,string][]){
    if(!u||out.length)continue;const t=await get(u);const n=(String(t.text).match(/BEGIN:VEVENT/g)||[]).length;
    if(n)out.push({input:arg,platform:"ical",confidence:"confirmed",note:`${n} events (${what})`,config:{name,platform:"ical",params:{url:u,city},source_type:"official-county",url:evUrl||origin}})}}
  // Trumba calendars (many cities, counties and universities) embed a "spud" naming the calendar; each has an iCal feed.
  if(!out.length){const tw=both.match(/trumba[\s\S]{0,400}?webName\s*:\s*["']([a-z0-9_.-]+)["']/i)?.[1]||both.match(/trumba\.com\/calendars\/([a-z0-9_.-]+?)(?:\.(?:ics|rss|xml)|[?"'\/])/i)?.[1];
   if(tw){const u=`https://www.trumba.com/calendars/${tw}.ics`,t=await get(u);const n=(String(t.text).match(/BEGIN:VEVENT/g)||[]).length;
    if(n)out.push({input:arg,platform:"ical",confidence:"confirmed",note:`${n} events (Trumba iCal)`,config:{name,platform:"ical",params:{url:u,city},source_type:"official-city",url:evUrl||origin}})}}
  // WordPress "The Events Calendar"
  if(!out.length)  {const t=await get(`${origin}/wp-json/tribe/events/v1/events?per_page=1`);const n=(()=>{try{return Number(JSON.parse(t.text)?.total)||0}catch{return 0}})();
   if(n)out.push({input:arg,platform:"tribe",confidence:"confirmed",note:`${n} upcoming events (The Events Calendar)`,config:{name,platform:"tribe",params:{url:origin,city},source_type:"official-city",url:evUrl||origin}})}
  // Localist (own subdomain or *.localist.com)
  if(!out.length){const loc=both.match(/https?:\/\/([a-z0-9.-]+)\/(?:event|calendar)[^"']*/i)&&/localist/i.test(both)?(both.match(/https?:\/\/([a-z0-9.-]*(?:localist\.com|calendar\.[a-z0-9.-]+))/i)?.[0]||origin):"";
   for(const base of [loc,origin].filter(Boolean)){const t=await get(`${base}/api/2/events?pp=1`);const n=(()=>{try{return Number(JSON.parse(t.text)?.page?.total)||0}catch{return 0}})();
    if(n){out.push({input:arg,platform:"localist",confidence:"confirmed",note:`Localist calendar at ${base}`,config:{name,platform:"localist",params:{url:base,city},source_type:"official-city",url:base}});break}}}
  // Google Calendar embedded on the page (many small museums, markets and nonprofits): its public iCal feed.
  if(!out.length){const srcs=[...new Set([...both.matchAll(/calendar\.google\.com\/calendar\/(?:u\/\d\/)?embed\?[^"'<>\s]*?[?&;]src=([^&"'<>\s]+)/gi)].map(m=>{try{return decodeURIComponent(m[1].replace(/&amp;/g,"&"))}catch{return m[1]}}))].slice(0,3);
   let best:{u:string;n:number}|null=null;
   for(const id of srcs){const u=`https://calendar.google.com/calendar/ical/${encodeURIComponent(id)}/public/basic.ics`,t=await get(u);
    const now=new Date().toISOString().slice(0,10).replace(/-/g,"");const n=[...String(t.text).matchAll(/DTSTART[^:]*:(\d{8})/g)].filter(m=>m[1]>=now).length;
    if(n&&(!best||n>best.n))best={u,n}}
   if(best)out.push({input:arg,platform:"ical",confidence:"confirmed",note:`${best.n} upcoming events (Google Calendar)`,config:{name,platform:"ical",params:{url:best.u,city},source_type:"venue",url:evUrl||origin}})}
  // Squarespace events page: ?format=json lists upcoming events.
  if(!out.length&&/squarespace/i.test(both)){
   for(const page of [...new Set([evUrl,`${origin}/events`,`${origin}/calendar`,`${origin}/upcoming-events`].filter(Boolean))]){
    const t=await get(`${page.replace(/[?#].*$/,"")}?format=json`);const n=(()=>{try{return(JSON.parse(t.text)?.upcoming||[]).length}catch{return 0}})();
    if(n){out.push({input:arg,platform:"squarespace",confidence:"confirmed",note:`${n} upcoming events (Squarespace)`,config:{name,platform:"squarespace",params:{url:page.replace(/[?#].*$/,""),city},source_type:"venue",url:page}});break}}}
  // OvationTix / AudienceView Professional box office linked from the site (many community theaters).
  if(!out.length){const ovt=both.match(/(?:ci\.ovationtix\.com|web\.ovationtix\.com\/trs\/cal)\/(\d{2,7})/i)?.[1];
   if(ovt){const t=await fetch("https://web.ovationtix.com/trs/api/rest/Production",{headers:{clientId:ovt,Accept:"application/json"}}).then(r=>r.ok?r.json():[]).catch(()=>[]);
    if(Array.isArray(t)&&t.length)out.push({input:arg,platform:"ovationtix",confidence:"confirmed",note:`${t.length} productions (OvationTix ${ovt})`,config:{name,platform:"ovationtix",params:{clientId:Number(ovt),city},source_type:"venue",url:`https://ci.ovationtix.com/${ovt}`}})}}
  // schema.org Event data (theaters, venues, ticketing pages): on the home page, the events page, or a linked show page.
  if(!out.length){const {eventsInJsonLd}=await import("../lib/sources/jsonld");
   const pages=[[url,html],...(evUrl?[[evUrl,evHtml]]:[])] as [string,string][];
   for(const [pu,ph] of pages){const n=eventsInJsonLd(ph).length;
    if(n){out.push({input:arg,platform:"jsonld",confidence:"confirmed",note:`${n} events (schema.org data)`,config:{name,platform:"jsonld",params:{url:pu,city},source_type:"venue",url:pu}});break}}
   if(!out.length&&evUrl){const origin2=new URL(evUrl).origin;
    const show=[...evHtml.matchAll(/href=["']([^"'#]+)["']/gi)].map(m=>{try{return new URL(m[1].replace(/&amp;/g,"&"),evUrl).toString()}catch{return""}}).find(u=>u.startsWith(origin2)&&u!==evUrl&&/\/(events?|shows?|productions?|performances?|tickets?|season)\/[^/]+/i.test(new URL(u).pathname));
    if(show){const t=await get(show);if(eventsInJsonLd(t.text).length)out.push({input:arg,platform:"jsonld",confidence:"confirmed",note:`schema.org data on each show page (${show})`,config:{name,platform:"jsonld",params:{url:evUrl,city},source_type:"venue",url:evUrl}})}}}
  // iCal feed link (Trumba, Google Calendar, CMS export)
  if(!out.length){const ics=[...both.matchAll(/(?:href|src)="([^"]*(?:\.ics\b|webcal:|[?&]ical=1|iCalendar\.aspx|calendar\/ical)[^"]*)"/gi)].map(x=>x[1].replace(/&amp;/g,"&"))[0];
   if(ics){const u=(()=>{try{return new URL(ics.replace(/^webcal:/i,"https:"),evUrl||origin).toString()}catch{return""}})();const t=u?await get(u):{text:""} as any;const n=(String(t.text).match(/BEGIN:VEVENT/g)||[]).length;
    if(n)out.push({input:arg,platform:"ical",confidence:"confirmed",note:`${n} events in iCal feed`,config:{name,platform:"ical",params:{url:u,city},source_type:"official-city",url:evUrl||origin}})}}
 }
 if(!out.length)out.push({input:arg,platform:"unknown",confidence:"likely",note:"No known calendar product detected on the home page; try the site's Events page URL instead"});
 return [...out,...igFound];
}

// Resolve redirects once (apex -> www): the password header is dropped on a redirect to another host.
let resolved:string|undefined;
async function siteBase(){if(resolved)return resolved;const u=(process.env.GOTODAY_URL||"").replace(/\/$/,"");try{resolved=new URL((await fetch(u)).url).origin}catch{resolved=u}return resolved}
const bodyOf=(f:Found,c:Cand)=>{
 const body={...f.config,region:c.region,timezone:c.tz||"America/New_York"};
 if(c.tz&&["ical","tribe","localist"].includes(String(body.platform)))body.params={...(body.params||{}),tz:c.tz};   // Panhandle west of the Apalachicola is Central time
 return body;
};
async function save(f:Found,c:Cand){
 const base=await siteBase(),secret=process.env.INGESTION_SECRET||"";
 const body=bodyOf(f,c);
 const post=async(extra:any)=>{const r=await fetch(`${base}/api/admin/sources`,{method:"POST",headers:{"content-type":"application/json",authorization:`Bearer ${secret}`},body:JSON.stringify({...body,...extra})});return{status:r.status,json:await r.json().catch(()=>({}))}};
 let r=await post({test:body.platform!=="instagram"});
 if(r.status===422)r=await post({remote:true,test:false}).then(x=>({...x,json:{...x.json,remote:true}}));
 return r.status===200?(r.json.remote?"saved (remote)":`saved (${r.json.sample?.count??"?"} events in 14 days)`):`not saved: ${r.json.error||r.status}`;
}

/** The add-path test without the add: POST the config with test+dryRun, so the site's own fetcher
 *  runs the next 14 days and reports — nothing is saved. Instagram is never site-tested (its save
 *  is untested too) and remote-only configs can't be tested from the site (the GitHub job fetches
 *  them), so both report pass:null instead of a fake verdict. */
async function testCandidate(f:Found,c:Cand):Promise<{pass:boolean|null;count?:number;note:string}>{
 if(f.platform==="instagram")return{pass:null,note:"not tested (Instagram)"};
 if(f.config?.remote)return{pass:null,note:"not tested from the site (remote-only — the GitHub job fetches it)"};
 const base=await siteBase(),secret=process.env.INGESTION_SECRET||"";
 try{
  const r=await fetch(`${base}/api/admin/sources`,{method:"POST",headers:{"content-type":"application/json",authorization:`Bearer ${secret}`},body:JSON.stringify({...bodyOf(f,c),test:true,dryRun:true})});
  const j:any=await r.json().catch(()=>({}));
  if(r.status===200&&j.ok)return{pass:true,count:j.sample?.count??0,note:`${j.sample?.count??0} events in 14 days`};
  return{pass:false,note:String(j.error||`HTTP ${r.status}`).slice(0,140)};
 }catch(e:any){return{pass:false,note:String(e?.message||e).slice(0,140)}}
}

const sigOf=(platform:string,params:any)=>`${platform}:${JSON.stringify(Object.entries(params||{}).filter(([k])=>!/^(default(City|Venue)|city|venue|branchCities|label)$/.test(k)).sort())}`;
async function main(){
 const cands:Cand[]=[];
 const file=process.env.DISCOVER_FILE;
 if(file){for(const line of readFileSync(file,"utf8").split("\n")){const l=line.trim();if(!l||l.startsWith("#"))continue;const [name,city,url,region,tz]=l.split("|").map(x=>x.trim());if(/^https?:/.test(url||""))cands.push({name,city,url,region,tz:tz||undefined})}}
 const text=process.argv.slice(2).join("\n")+"\n"+(process.env.DISCOVER_URLS||"");
 for(const m of text.matchAll(/(?:([A-Z][A-Za-z .'-]*?,\s*[A-Z]{2})\s*=\s*)?(https?:\/\/[^\s,]+)/g))cands.push({city:m[1]||"",url:m[2]});
 if(!cands.length){console.error('Usage: discover-sources.ts "City, ST=https://site" ... or DISCOVER_FILE=discovery/candidates.txt');process.exit(1)}
 if(process.env.GOTODAY_URL)await siteBase(); // before Chrome takes over GET requests
 if(process.env.USE_BROWSER==="1")await installBrowserFetch();
 const doSave=process.env.SAVE==="1"&&process.env.GOTODAY_URL&&process.env.INGESTION_SECRET;
 const all:(Found&{saved?:string})[]=[];
 // Sites already covered (a saved source on the same host) are skipped, so adding lines for a new state doesn't
 // re-check and re-save every earlier state. REDISCOVER=1 checks everything again.
 const known=new Set<string>(),savedSigs=new Map<string,string>(),knownNames=new Set<string>();
 if(doSave&&process.env.REDISCOVER!=="1"){
  const host=(u:unknown)=>{try{return new URL(String(u)).hostname.replace(/^www\./,"")}catch{return""}};
  try{const r=await fetch(`${await siteBase()}/api/admin/sources`,{headers:{authorization:`Bearer ${process.env.INGESTION_SECRET}`}});const j:any=await r.json();
   for(const c of (j.sources||j.configs||[])){for(const u of [c.url,c.params?.url,c.params?.site,c.params?.baseUrl,c.params?.listUrl])if(host(u))known.add(host(u));savedSigs.set(sigOf(c.platform,c.params),c.name);knownNames.add(c.name)}}catch(e){console.log("Couldn't read saved sources:",String(e))}
 }
 for(const c of cands){
  {const h=(()=>{try{return new URL(c.url).hostname.replace(/^www\./,"")}catch{return""}})();if(h&&known.has(h)&&process.env.IG_SCAN!=="1"){console.log(`skip (already a source) ${c.name||c.url}`);continue}}
  const f:Found[]=await probe(c).catch(e=>[{input:c.name||c.url,platform:"error",confidence:"likely",note:String(e?.message||e)}]);
  // One site can run several products (a city calendar plus its library's); keep their saved names distinct.
  if(f.filter(x=>x.config).length>1)for(const x of f)if(x.config&&/^(communico|bibliocommons|libcal)$/.test(x.platform)&&!/librar/i.test(x.config.name))x.config.name=`${x.config.name.replace(/^(City|Town|Village) of /i,"")} Public Library`;
  for(const x of f){
   let saved:string|undefined;
   // One calendar found from two sites (a county page and its library page both pointing at the same LibCal) is saved once.
   const sig=x.config?sigOf(x.platform,x.config.params):"";
   if(x.config&&savedSigs.has(sig)){console.log(`skip (same calendar as ${savedSigs.get(sig)}) ${x.input}`);continue}
   // A source already saved under this name keeps its settings (a re-check never swaps a working calendar for another).
   if(x.config&&knownNames.has(x.config.name)&&process.env.REDISCOVER!=="1"){console.log(`skip (already saved as ${x.config.name}) ${x.input}`);continue}
   // Pre-test every candidate (nothing is saved): the results list carries pass/fail per candidate.
   if(x.config&&process.env.GOTODAY_URL&&process.env.INGESTION_SECRET)x.tested=await testCandidate(x,c).catch((e:any)=>({pass:false,note:String(e?.message||e).slice(0,140)}));
   if(doSave&&x.config&&x.confidence==="confirmed")saved=await save(x,c).catch(e=>`not saved: ${e?.message||e}`);
   if(x.config&&saved?.startsWith("saved")){savedSigs.set(sig,x.config.name);knownNames.add(x.config.name)}   // a second find for the same site this run doesn't replace the first
   const t=x.tested?`  [test: ${x.tested.pass===true?`PASS — ${x.tested.note}`:x.tested.pass===false?`FAIL — ${x.tested.note}`:x.tested.note}]`:"";
   all.push({...x,saved});console.log(`${x.platform.padEnd(14)} ${x.confidence.padEnd(9)} ${x.input}  — ${x.note}${t}${saved?`  [${saved}]`:""}`);
  }
 }
 const needsReview=all.filter(x=>x.config&&x.confidence!=="confirmed");
 console.log("\nNeeds a manual look (likely platform, not auto-saved):\n"+JSON.stringify(needsReview.map(x=>x.config),null,1));
 // Candidates the site's own fetcher already proved (14 days, dry run) but that weren't auto-saved:
 // the human step left is exactly one save per config.
 const readyToAdd=all.filter(x=>x.config&&x.tested?.pass===true&&!(x.saved||"").startsWith("saved"));
 if(readyToAdd.length)console.log("\nTested OK — ready to add (one click each: save the config in admin):\n"+JSON.stringify(readyToAdd.map(x=>x.config),null,1));
 const testCell=(x:(typeof all)[number])=>!x.tested?"":x.tested.pass===true?`✅ ${x.tested.count??0} events in 14 days`:x.tested.pass===false?`❌ ${x.tested.note.replace(/\|/g,"/")}`:`— ${x.tested.note.replace(/\|/g,"/")}`;
 if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,["### Source discovery","","| Site | Platform | Confidence | Notes | Test (14 days) | Saved |","|---|---|---|---|---|---|",
  ...all.map(x=>`| ${x.input} | ${x.platform} | ${x.confidence} | ${x.note.replace(/\|/g,"/").slice(0,200)} | ${testCell(x)} | ${x.saved||""} |`),"",
  readyToAdd.length?"#### Tested OK — ready to add (one click each: save the config in admin)\n```json\n"+JSON.stringify(readyToAdd.map(x=>x.config),null,1)+"\n```":"",
  needsReview.length?"#### Likely matches to review\n```json\n"+JSON.stringify(needsReview.map(x=>x.config),null,1)+"\n```":"",""].join("\n"));
 await closeBrowserFetch();
}
main().catch(e=>{console.error(e);process.exit(1)});
