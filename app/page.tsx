"use client";
import {kidAgeRange} from "../lib/facets";
import {useEffect,useMemo,useRef,useState} from "react";
import SaveButton from "./components/SaveButton";
import EventCard from "./components/EventCard";
import PlaceCard from "./components/PlaceCard";
import {hasWorthGoing} from "../lib/love";
import NavMe from "./components/NavMe";
import ReplyBanner from "./components/ReplyBanner";
import Dropdown from "./components/Dropdown";
import CalendarChoice from "./components/CalendarChoice";
import {useT,LangPicker} from "./components/Lang";
import {loadMe,onSavedChange,guestSaved} from "./components/saved";
import {type T, type EventItem, AGE_BANDS, CHIPS, SETTINGS, AREAS, RANGES, TIMES, DEFAULT_ZIP, fmt, norm, matchesQueryWords, upcomingDays, dayLabel, nextWeekendLabel, detailHref, store} from "./components/homeShared";
import {PLACE_CATEGORIES,categoryLabel,rangeDays,originQuery,QUIET_DAY_MAX_EVENTS} from "../lib/attractionsPure";
export default function Home(){
 const {t,locale}=useT();
 const[zipErr,setZipErr]=useState(""),lastGood=useRef(""),[zip,setZip]=useState(""),[searchedZip,setSearchedZip]=useState(""),[coords,setCoords]=useState<{lat:number;lng:number}|null>(null);
 const[radius,setRadius]=useState("25"),[range,setRange]=useState("today"),[selected,setSelected]=useState<string[]>([]),[ageBands,setAgeBands]=useState<string[]>([]),[moreOpen,setMoreOpen]=useState(false),[setting,setSetting]=useState("Any"),[dropIn,setDropIn]=useState(false),[spanish,setSpanish]=useState(false),[seniors,setSeniors]=useState(false),[worthOnly,setWorthOnly]=useState(false);
 const[timeFilter,setTimeFilter]=useState("Any time"),[view,setView]=useState<"all"|"big"|"fav">("all"),[bigRange,setBigRange]=useState("today"),[bigRadius,setBigRadius]=useState("25"),[sort,setSort]=useState("Nearest"),[query,setQuery]=useState("");
 const[soon,setSoon]=useState<{place:string|null}|null>(null),[events,setEvents]=useState<EventItem[]>([]),[loading,setLoading]=useState(false),[message,setMessage]=useState(""),[toast,setToast]=useState("");
 // Places that match the search box by name — shown on the Places tab while a search is active, never interleaved with the dated results.
 const[places,setPlaces]=useState<{slug:string;name:string;town:string;category:string;paid:boolean;summaryLine:string|null;imageUrl:string|null;miles:number|null}[]>([]);
 // Events / Places tab switch, shown whenever results are showing — any search
 // (ZIP, location, or keyword) — never on the pre-search start screen. Events is
 // the default; the two lists are never shown together, never interleaved.
 const[resultTab,setResultTab]=useState<"events"|"places">("events");
 // Places-tab filters: the same filter bar, place-flavoured — categories instead
 // of event interests, admission instead of the Free/Paid interest chips. Kept
 // separate from the event filters so switching tabs never loses either side.
 const[placeCats,setPlaceCats]=useState<string[]>([]),[placePaid,setPlacePaid]=useState<"all"|"free"|"paid">("all");
 // Places-tab mode row (All places / Popular / Favorites), kept separate from the
 // events view so switching tabs never loses either side's mode. Popular has no
 // popularity data for places yet, so it lists the same nearby places in proximity
 // order; Favorites shows the saved places — 2C adds the save UI, so it is empty
 // until then.
 const[placeMode,setPlaceMode]=useState<"all"|"big"|"fav">("all");
 // Saved ids (signed-in account or this browser's guest saves), for the
 // Places-tab Favorites filter.
 const[savedIds,setSavedIds]=useState<string[]>([]);
 useEffect(()=>{let live=true;const refresh=()=>{loadMe().then(m=>{if(live)setSavedIds(m.signedIn?(m.saved||[]):guestSaved().map(x=>x.id))})};refresh();const off=onSavedChange(refresh);return()=>{live=false;off()}},[]);

 // Big events have their own span (next 7 / 30 days) and distance; load() uses them while that view is on.
 const bigOnly=view!=="all";   // "Coming up" and "Favorites" share the 7/30-day span and their own distance
 const big=useRef({view:"all",range:"today",radius:"25"});
 big.current={view,range:bigRange,radius:bigRadius};
 const loadedAt=useRef(0);
 const loadedQuery=useRef("");   // the keyword last sent to the server ("" = no server search yet)
 async function load(z:string,r:string,c:{lat:number;lng:number}|null,rad:string,qq=query){
  if(big.current.view!=="all"){r=big.current.range;rad=big.current.radius}
  setLoading(true);setMessage("");setSoon(null);
  try{
   const now=new Date(),today=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;
   const q=new URLSearchParams({postalCode:z||DEFAULT_ZIP,radius:rad,range:r,today});
   if(c){q.set("lat",String(c.lat));q.set("lng",String(c.lng))}
   // Keyword search: the server narrows the rows (a word that matches nothing on
   // this page isn't "no match anywhere"); the box below still refines instantly.
   const qqTrim=(qq||"").trim();if(qqTrim)q.set("q",qqTrim.slice(0,100));
   loadedQuery.current=qqTrim;
   if(big.current.view==="big")q.set("hot","1");   // Popular: ranked by real interest signals
   if(big.current.view==="fav")q.set("popular","1");
   const d=await (await fetch("/api/events?"+q,{cache:"no-store"})).json();
   // A ZIP that doesn't exist: explain it under the search box and keep whatever was showing before.
   if(d.invalidZip){setZipErr(t("We couldn't find ZIP code {zip}. Please check the number and try again.",{zip:z}));setSearchedZip(lastGood.current);return false}
   // The ZIP lookup service didn't answer: say so and keep the previous results —
   // never silently show another area's events.
   if(d.zipLookupFailed){setZipErr(t("We couldn't look up that ZIP code right now — the lookup service didn't answer. Please try again in a moment."));setSearchedZip(lastGood.current);return false}
   if(!c&&z)lastGood.current=z;
   setEvents(d.events||[]);loadedAt.current=Date.now();
   setSoon(d.coverage&&d.coverage.covered===false?{place:d.coverage.place||null}:null);
   if(d.coverage?.covered===false)return;
   if(!d.events?.length&&big.current.view==="fav"){setMessage("No favorites near you yet. Tap ♡ on events you like: the ones people save the most show up here.");return}
   if(!d.events?.length&&big.current.view==="big"){setMessage("Nothing popular nearby yet for this day. Try This weekend or a bigger distance.");return}
   if(!d.events?.length)setMessage(r==="today"?"Nothing else found for today nearby. Try Tomorrow, Next Weekend, or a bigger distance.":"Nothing found for this period yet. Try a bigger distance.");
  }catch{setEvents([]);setMessage("Events are temporarily unavailable.")}
  finally{setLoading(false)}
 }

 // Coming back from an event page: restore the exact view (results, filters, scroll) saved in this tab.
 // Otherwise start from ?zip= in the link, else the last ZIP used on this device, else the default.
 const VIEW="gotoday:view";
 const [restored,setRestored]=useState(false);
 useEffect(()=>{
  const fromUrl=new URLSearchParams(location.search).get("zip");
  const qFromUrl=new URLSearchParams(location.search).get("q")||"";
  let v:any=null;try{v=JSON.parse(sessionStorage.getItem(VIEW)||"null")}catch{}
  const today=new Date().toDateString();
  // Coming BACK to the page restores the view (search, filters, scroll). A refresh, the logo, or a new visit starts fresh.
  const nav=(performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming|undefined)?.type;
  let realReload=false;try{const seen=sessionStorage.getItem("gotoday:load");realReload=nav==="reload"&&seen!==String(performance.timeOrigin);sessionStorage.setItem("gotoday:load",String(performance.timeOrigin))}catch{}
  const freshParam=new URLSearchParams(location.search).has("fresh");
  // Returning = coming back from any other GoToday page (an event, My GoToday, sign-in…), by link or the browser's Back.
  let returning=nav==="back_forward";try{returning=returning||sessionStorage.getItem("gotoday:openedEvent")==="1";sessionStorage.removeItem("gotoday:openedEvent")}catch{}
  if(freshParam||realReload||!returning){try{sessionStorage.removeItem(VIEW)}catch{};v=null}
  if(freshParam)history.replaceState(null,"",location.pathname+(fromUrl?`?zip=${fromUrl}`:""));
  // Coming back restores what you were looking at even if the address still has an older ?zip= (you then used your location).
  if(v&&v.day===today&&Date.now()-v.savedAt<45*60e3&&(returning||!fromUrl||fromUrl===v.searchedZip)){
   setZip(v.zip);setSearchedZip(v.searchedZip);setCoords(v.coords);setRadius(v.radius);setRange(v.range);setSelected(v.selected);setAgeBands(v.ageBands);setWorthOnly(!!v.worthOnly);
   setMoreOpen(v.moreOpen);setSetting(v.setting);setDropIn(v.dropIn);setSpanish(v.spanish);setSeniors(v.seniors);setTimeFilter(v.timeFilter);setView(v.view==="big"||v.view==="fav"?v.view:"all");if(v.bigRange)setBigRange(v.bigRange==="today"||v.bigRange==="thisweekend"||v.view!=="big"?v.bigRange:"today");if(v.bigRadius)setBigRadius(v.bigRadius);setSort(v.sort);setQuery(v.query);setResultTab(v.resultTab==="places"?"places":"events");if(Array.isArray(v.placeCats))setPlaceCats(v.placeCats);if(v.placePaid==="free"||v.placePaid==="paid")setPlacePaid(v.placePaid);if(v.placeMode==="big"||v.placeMode==="fav")setPlaceMode(v.placeMode);
   setEvents(v.events||[]);setMessage(v.message||"");setSoon(v.soon||null);setRestored(true);
   try{history.scrollRestoration="manual"}catch{}
   const y=v.scrollY||0;requestAnimationFrame(()=>requestAnimationFrame(()=>window.scrollTo(0,y)));
   // Results loaded more than 5 minutes ago: show them right away, then quietly refresh (spots left, "Full", times).
   loadedAt.current=v.loadedAt||0;
   if(v.searchedZip||v.coords){if(Date.now()-(v.loadedAt||0)>5*60e3){big.current={view:v.view==="big"||v.view==="fav"?v.view:"all",range:v.bigRange||"today",radius:v.bigRadius||"25"};
    setTimeout(()=>{load(v.searchedZip,v.range,v.coords,v.radius,v.query||"").then(()=>requestAnimationFrame(()=>window.scrollTo(0,y)))},50)}}
   return;
  }
  // Fresh page: nothing searched yet. Empty ZIP box, default filters, no results until the person
  // enters a ZIP or uses their location. A ?zip= link searches that ZIP right away.
  const z=fromUrl&&/^\d{5}$/.test(fromUrl)?fromUrl:"";
  setZip(z);setSearchedZip(z);setCoords(null);setRadius("25");setEvents([]);setRestored(true);
  setQuery(qFromUrl);
  if(z)load(z,"today",null,"25",qFromUrl);
 },[]);
 // Keep the saved view current (filters, results and scroll position) so "Back" lands where you were.
 useEffect(()=>{
  if(!restored)return;
  const save=()=>{try{sessionStorage.setItem(VIEW,JSON.stringify({view,bigRange,bigRadius,zip,searchedZip,coords,radius,range,selected,ageBands,moreOpen,setting,dropIn,spanish,seniors,worthOnly,timeFilter,sort,query,resultTab,placeCats,placePaid,placeMode,
   events,message,soon,scrollY:window.scrollY,savedAt:Date.now(),loadedAt:loadedAt.current,day:new Date().toDateString()}))}catch{}};
  save();
  let t:any=null;const onScroll=()=>{clearTimeout(t);t=setTimeout(save,150)};
  // Leaving for another GoToday page (an event, My GoToday, Create…) — but not the logo, which means "start over".
  const onClick=(e:MouseEvent)=>{const a=(e.target as HTMLElement)?.closest?.("a") as HTMLAnchorElement|null;
   if(a){try{const u=new URL(a.href,location.href);if(u.origin===location.origin&&!u.searchParams.has("fresh"))sessionStorage.setItem("gotoday:openedEvent","1")}catch{}}
   save()};
  window.addEventListener("scroll",onScroll,{passive:true});window.addEventListener("pagehide",save);document.addEventListener("click",onClick,true);
  return()=>{clearTimeout(t);window.removeEventListener("scroll",onScroll);window.removeEventListener("pagehide",save);document.removeEventListener("click",onClick,true)};
 },[restored,view,bigRange,bigRadius,zip,searchedZip,coords,radius,range,selected,ageBands,moreOpen,setting,dropIn,spanish,seniors,worthOnly,timeFilter,sort,query,resultTab,placeCats,placePaid,placeMode,events,message,soon]);

 // Typing in the search box refines the cards instantly (client filter); after a short
 // pause the server narrows the list too, so the search isn't limited to this page's
 // rows. The keyword rides in the address (?q=) so a search can be shared or reloaded.
 useEffect(()=>{
  if(!restored||!(coords||searchedZip))return;
  const qq=query.trim();
  if(qq===loadedQuery.current)return;
  const t=setTimeout(()=>{
   try{const u=new URLSearchParams(location.search);if(qq)u.set("q",qq);else u.delete("q");history.replaceState(null,"",`${location.pathname}${u.toString()?`?${u}`:""}`)}catch{}
   load(searchedZip,range,coords,radius,qq);
  },500);
  return()=>clearTimeout(t);
 },[query]);

 // Places load: the same search, distance and day/time as the events — the Places
 // tab is the same results through the place lane, not a bare list. Runs whenever
 // the search or a place filter changes, so switching tabs is instant and tapping
 // "Use my location" after typing re-runs it with the new spot (the old effect
 // only ran on query changes, so distances went stale until the next keystroke).
 async function loadPlaces(){
  const qq=query.trim(),pq=new URLSearchParams();
  if(qq.length>=2)pq.set("q",qq);
  if(coords){pq.set("lat",String(coords.lat));pq.set("lng",String(coords.lng))}
  else if(searchedZip)pq.set("zip",searchedZip);
  pq.set("radius",radius);
  pq.set("days",rangeDays(range).join(","));
  if(timeFilter!=="Any time")pq.set("time",timeFilter.toLowerCase());
  if(placeCats.length)pq.set("cat",placeCats.join(","));
  if(placePaid!=="all")pq.set("paid",placePaid);
  if(setting!=="Any")pq.set("setting",setting.toLowerCase());
  try{const d=await (await fetch("/api/places?"+pq,{cache:"no-store"})).json();setPlaces(d.places||[])}catch{setPlaces([])}
 }
 useEffect(()=>{
  if(!restored||!(coords||searchedZip))return;
  const t=setTimeout(()=>{loadPlaces()},300);
  return()=>clearTimeout(t);
 },[query,placeCats,placePaid,radius,range,timeFilter,setting,coords,searchedZip,restored]);

 // A search can start from far down the page (the sample strip): jump to the
 // results right away so the "Searching…" state is visible at once, instead of
 // only after the fetch lands — until then the person can't tell the tap did
 // anything. A failed search goes back to the top, where the ZIP error under
 // the search box is in view.
 function searchZip(z:string){setZipErr("");setResultTab("events");if(!/^\d{5}$/.test(z)){setZipErr(z?t("A ZIP code has 5 digits, like 33326."):t("Enter a ZIP code to search."));return Promise.resolve(false)}store.set("gotoday:zip",z);setCoords(null);setSearchedZip(z);try{const qq=query.trim();history.replaceState(null,"",`${location.pathname}?zip=${z}${qq?`&q=${encodeURIComponent(qq)}`:""}`)}catch{}document.getElementById("results")?.scrollIntoView({behavior:"smooth"});return load(z,range,null,radius).then(ok=>{if(ok!==false)document.getElementById("results")?.scrollIntoView({behavior:"smooth"});else window.scrollTo({top:0,behavior:"smooth"});return ok})}
 function submitZip(){searchZip(zip.trim())}
 // "Use my location": the button itself shows progress (finding you → loading events) and can't be pressed twice;
 // problems are explained right under it, where the person is looking.
 const[locating,setLocating]=useState(false),[locErr,setLocErr]=useState(""),[locNote,setLocNote]=useState("");
 function useLocation(onDone?:()=>void){
  if(locating){onDone?.();return}setLocErr("");setLocNote("");
  if(!navigator.geolocation){setLocErr(t("Your browser can't share its location. Enter a ZIP code instead."));onDone?.();return}
  setLocating(true);
  // The "Finding your location…" spinner lives in the hero, above the fold:
  // while the browser asks permission, nothing down at the samples says
  // anything is happening. Bring the hero into view right away.
  window.scrollTo({top:0,behavior:"smooth"});
  // If the browser's permission prompt is ignored, don't spin forever.
  const guard=setTimeout(()=>{setLocating(false);setLocErr(t("Waiting for permission — tap Allow in your browser's location prompt, or enter a ZIP code."));onDone?.()},20000);
  const use=async(c:{lat:number;lng:number},note=""):Promise<void>=>{clearTimeout(guard);setLocErr("");setLocNote(note);setResultTab("events");setCoords(c);setSearchedZip("");setZip("");setLocating(false);
   setTimeout(()=>document.getElementById("results")?.scrollIntoView({behavior:"smooth"}),50);try{history.replaceState(null,"",location.pathname)}catch{};await load("",range,c,radius);onDone?.()};
  // The phone couldn't say where it is in time (common indoors / on Wi-Fi): use where you were last time, else an
  // approximate location from the connection, and say so — instead of only an error.
  const fallback=async(code:number)=>{
   let last:any=null;try{last=JSON.parse(localStorage.getItem("gt-last-loc")||"null")}catch{}
   const g:any=await fetch("/api/geo",{cache:"no-store"}).then(r=>r.json()).catch(()=>null);
   if(g?.ok&&g.country==="US")return use({lat:g.lat,lng:g.lng},t("Showing events near {city} (approximate). Tap Use my location again for your exact spot.").replace("{city}",g.city||g.region||"you"));
   if(last&&Number.isFinite(last.lat))return use({lat:last.lat,lng:last.lng},t("Showing events near your last location. Tap Use my location again to update it."));
   clearTimeout(guard);setLocating(false);
   setLocErr(g?.ok&&g.country&&g.country!=="US"?t("You seem to be outside the US right now. Enter a ZIP code to see events there."):t(code===3?"Finding your location took too long. Try again, or enter a ZIP code.":"Couldn't find your location. Try again, or enter a ZIP code."));onDone?.();
  };
  navigator.geolocation.getCurrentPosition(async p=>{const c={lat:p.coords.latitude,lng:p.coords.longitude};try{localStorage.setItem("gt-last-loc",JSON.stringify(c))}catch{};await use(c)},
   e=>{if(e.code===1){clearTimeout(guard);setLocating(false);setLocErr(t("Location is turned off for this site. Allow it in your browser settings, or enter a ZIP code."));onDone?.();return}fallback(e.code)},
   {timeout:12000,maximumAge:1800000,enableHighAccuracy:false});
 }
 function switchMode(v:"all"|"big"|"fav"){if(v===view)return;const ok=v==="big"?["today","thisweekend"]:["next7","next30"];const br=v==="all"||ok.includes(big.current.range)?big.current.range:ok[v==="big"?0:1];if(br!==bigRange)setBigRange(br);big.current={...big.current,view:v,range:br};setView(v);setSort(v==="all"?"Nearest":v==="big"?"Popular":"Soonest");load(searchedZip,range,coords,radius)}
 function chooseBigRange(r:string){setBigRange(r);big.current={...big.current,range:r};load(searchedZip,range,coords,radius)}
 function chooseBigRadius(rad:string){setBigRadius(rad);big.current={...big.current,radius:rad};load(searchedZip,range,coords,radius)}
 function chooseRange(r:string){setRange(r);load(searchedZip,r,coords,radius)}
 function chooseRadius(rad:string){setRadius(rad);store.set("gotoday:radius",rad);load(searchedZip,range,coords,rad)}
 function toggleChip(c:string){if(c==="All"){setSelected([]);setAgeBands([]);setSetting("Any");setDropIn(false);setSpanish(false);setSeniors(false);setWorthOnly(false);return}setSelected(s=>s.includes(c)?s.filter(x=>x!==c):[...s,c])}

 async function share(e:EventItem){
  if(e.id?.startsWith("db-"))fetch("/api/track",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({id:e.id,action:"share"}),keepalive:true}).catch(()=>{});
  const url=!e.id?(e.url||location.origin):`${location.origin}/events/${encodeURIComponent(e.id||"")}`;
  const text=`${e.title} — ${fmt(e.date,e.time,t,locale)} · ${e.venue||e.city}`;
  try{if(navigator.share){await navigator.share({title:e.title,text,url});return}}catch(err:any){if(err?.name==="AbortError")return}
  try{await navigator.clipboard.writeText(`${text}\n${url}`);setToast(t("Link copied"))}catch{setToast(t("Couldn't copy link"))}
  setTimeout(()=>setToast(""),2200);
 }

 const filtered=useMemo(()=>{
  const qWords=norm(query).split(" ").filter(w=>w.length>1),interests=selected.filter(x=>x!=="Free"),big=view==="big";
  return events.filter(e=>{
   const tags=new Set([e.category,...(e.tags||[])]);
   // Interests come from the server's facets (one consistent reading of every source); chips combine with OR.
   const facets=new Set(e.facets||[...tags].filter(Boolean) as string[]);
   const cm=(interests.length===0||interests.some(x=>facets.has(x)))&&(!selected.includes("Free")||facets.has("Free")||!!e.isFree);
   const more=(setting==="Any"||tags.has(setting))&&(!dropIn||tags.has("Drop-in"))&&(!spanish||tags.has("En Español"))&&(!seniors||tags.has("Seniors")||(e.ageMin!=null&&e.ageMin>=50));
   // Kids' ages: an event counts when its range overlaps a chosen band; a kids event that gives no ages is for any age.
   const kr=kidAgeRange(e as any);
   const am=!selected.includes("Kids")||ageBands.length===0||!facets.has("Kids")||kr==null||AGE_BANDS.some(([l,lo,hi])=>ageBands.includes(l)&&(l==="All ages"?kr[0]<=2&&kr[1]>=17:kr[0]<=hi&&kr[1]>=lo));
   const h=e.time?Number(e.time.slice(0,2)):-1;
   const tm=timeFilter==="Any time"||h<0||(timeFilter==="Morning"&&h<12)||(timeFilter==="Afternoon"&&h>=12&&h<17)||(timeFilter==="Evening"&&h>=17);
   return cm&&am&&more&&tm&&(!worthOnly||!!(e as any).worthGoing)&&matchesQueryWords(e,qWords);
  }).sort((a,b)=>{
   // Nearest (default): day by day, closest first within each day. Soonest: by start time.
   const when=((a.date||"")+(a.time||"")).localeCompare((b.date||"")+(b.time||""));
   if(view==="fav"&&((b as any).saves||0)!==((a as any).saves||0))return((b as any).saves||0)-((a as any).saves||0);   // most-loved first
   if(view==="big"&&sort==="Popular")return((b as any).popularity||0)-((a as any).popularity||0)||when;
   if(sort!=="Nearest")return when;
   return (a.date||"").localeCompare(b.date||"")||(a.distanceMiles??999)-(b.distanceMiles??999)||when;
  });
 },[events,view,selected,timeFilter,sort,query,ageBands,setting,dropIn,spanish,seniors,worthOnly]);

 // Big events: a festival on several days is one card ("+2 more days"), soonest date first.
 const shown=useMemo<EventItem[]>(()=>{if(!bigOnly)return filtered;const m=new Map<string,EventItem&{moreDates:string[]}>();
  for(const e of filtered){const k=`${norm(e.title)}|${norm(e.venue||e.city||"")}`,x=m.get(k);if(!x)m.set(k,{...e,moreDates:[] as string[]});else if(e.date&&x.date!==e.date&&!x.moreDates.includes(e.date))x.moreDates.push(e.date)}
  return[...m.values()]},[filtered,bigOnly]);
 // Places-tab mode: All and Popular list the same nearby places (no popularity
 // data for places yet, so Popular is proximity order, not a ranking); Favorites
 // shows only the saved places.
 const placesShown=placeMode==="fav"?places.filter(p=>savedIds.includes(p.slug)):places;
 const moreCount=(setting!=="Any"?1:0)+(dropIn?1:0)+(spanish?1:0)+(seniors?1:0);
 // On the Places tab only Setting applies (Drop-in / En Español / Seniors have no
 // place data), so the More-filters badge there counts Setting alone.
 const placeMoreCount=setting!=="Any"?1:0;
 const moreShown=resultTab==="places"?placeMoreCount:moreCount;
 // The "Worth going" filter chip appears only when at least one result earned the tag.
 const hasWorth=hasWorthGoing(events as any);
 const where=coords?t("your location"):searchedZip||t("your area"),hasPlace=!!(coords||searchedZip);
 // The origin the place links carry (geolocation coords when set, else the
 // searched ZIP — the same rule loadPlaces uses for /api/places), so the
 // browse and the place page measure from this same origin instead of
 // falling back to the edge/default on their own.
 const placeOrigin=originQuery({lat:coords?.lat,lng:coords?.lng,zip:searchedZip});
 // First-timers see proof before they search: three sample cards showing the kind of events
 // the site lists. They are illustrations, not listings — no real venue, no date — and every
 // click opens the location prompt instead of an event page, so nobody is sent somewhere
 // that isn't near them.
 const SAMPLES=[{image:"https://cdn.prod.website-files.com/5e78caf02f8ca077073f350e/5e84df40cad8a37082f6ad7f_new-york-city-dawn-P8QMA8J.jpg",title:"Concert under the city skyline"},{image:"https://images.stockcake.com/public/f/e/2/fe24fdb1-593a-46c0-8433-ef9f468dbb3f/vibrant-farmers-market-stockcake.jpg",title:"Saturday farmers market"},{image:"https://images.pexels.com/photos/8694375/pexels-photo-8694375.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&dpr=1",title:"Summer music festival"}];
 const[promptOpen,setPromptOpen]=useState(false),[promptZip,setPromptZip]=useState(""),[promptErr,setPromptErr]=useState(""),[promptBusy,setPromptBusy]=useState<"zip"|"loc"|null>(null);
 function closePrompt(){setPromptOpen(false);setPromptBusy(null)}
 // The prompt stays open while the search runs, with the tapped button
 // showing its progress — closing it at once left the person staring at the
 // samples with no sign anything was happening. It closes when the results
 // land; closing it by hand never stops the search.
 async function submitPrompt(){if(!/^\d{5}$/.test(promptZip.trim())){setPromptErr(promptZip.trim()?t("A ZIP code has 5 digits, like 33326."):t("Enter a ZIP code to search."));return}setPromptErr("");setPromptBusy("zip");try{await searchZip(promptZip.trim())}finally{closePrompt()}}
 return <main className="page">
  <section className="hero">
   <nav><a className="logo" href="/?fresh=1">Go<span>Today</span></a><span className="navRight"><LangPicker/><NavMe/><a className="createBtn" href="/create" aria-label={t("Create event")}><span aria-hidden>+</span><span className="createTxt">{t("Create")}</span><span className="hideXs">{t(" event")}</span></a></span></nav>
   <ReplyBanner/>
   <div className="heroContent">
    <div className="eyebrow">{t("EXPLORE MORE. TODAY.")}</div>
    <h1>{t("Find free events")} <span>{t("near you.")}</span></h1>
    <p className="heroLead">{t("Free and local things happening near you — from library storytimes to park concerts.")}</p>
    <form className="searchRow" onSubmit={ev=>{ev.preventDefault();submitZip()}}>
     <input inputMode="numeric" autoComplete="postal-code" maxLength={5} aria-label={t("ZIP code")} data-zip value={zip} onChange={e=>{setZip(e.target.value.replace(/\D/g,""));if(zipErr)setZipErr("")}} aria-invalid={!!zipErr} aria-describedby="zipErr" placeholder={t("ZIP code")}/>
     <button type="submit" className="go">{loading?"…":t("Search")}</button>
    </form>
    {zipErr&&<p className="locErr zipErr" id="zipErr" role="alert">{zipErr}</p>}
    <button type="button" className={`locate${locating||(loading&&coords)?" busy":""}`} onClick={()=>useLocation()} disabled={locating||(loading&&!!coords)} aria-live="polite">
     {locating?<><span className="spin" aria-hidden/>{t("Finding your location…")}</>:loading&&coords?<><span className="spin" aria-hidden/>{t("Finding events near you…")}</>:"📍 "+t("Use my location")}
    </button>
    {locErr&&<p className="locErr" role="alert">{locErr}</p>}
    {locNote&&!locErr&&<p className="muted" style={{textAlign:"center",fontSize:14,margin:"8px 0 0"}}>{locNote}</p>}
   </div>
  </section>

  {!hasPlace&&<section className="content start" id="results">
   <div className="startIcon">📍</div>
   <h2>{t("Where are you exploring?")}</h2>
   <p>{t("Enter a ZIP code above or tap")} <b>{t("Use my location")}</b> {t("to see what's happening near you today.")}</p>
   <div className="label">{t("OR PICK AN AREA")}</div>
   <div className="chips startAreas">{AREAS.map(([l,z])=><button key={z} type="button" onClick={()=>{setZip(z);searchZip(z)}}>{l}</button>)}</div>
   <div className="todayStrip">
    <div className="label">{t("Events like these, near you")}</div>
    <div className="grid">{SAMPLES.map(s=><article className="card" key={s.title}>
     <div className="pic cover" style={{cursor:"pointer",background:"linear-gradient(135deg,#7c3aed,#db2777)"}} onClick={()=>setPromptOpen(true)} aria-hidden>
      <img className="picMain" src={s.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={x=>{const a=x.currentTarget.parentElement as HTMLElement;a.classList.add("noimg");x.currentTarget.remove();const n=a.querySelector("span") as HTMLElement|null;if(n)n.style.display="flex"}}/>
      <span style={{display:"none"}}><i>🎉</i></span>
      <em className="freeBadge">{t("Free")}</em>
     </div>
     <div className="cardBody">
      <h3>{t(s.title)}</h3>
      <div className="actions"><button type="button" className="primary" onClick={()=>setPromptOpen(true)}>{t("Find near me")}</button></div>
     </div>
    </article>)}</div>
   </div>
  </section>}
  {hasPlace&&<section className="content" id="results">
   <div className="toolbar">
    <div className="where"><b>📍 {where}</b><span className="rangeLabel">{t("within {n} mi",{n:resultTab==="places"?radius:bigOnly?bigRadius:radius})}</span></div>
    <input type="search" placeholder={t("Search events")} value={query} onChange={e=>{const v=e.target.value;if(!query.trim()&&v.trim())setResultTab("events");setQuery(v)}}/>
   </div>

   {/* Events / Places switch, centered in the band under the search bar: the two
    lists stay separate — the dated results, or the matching places — never
    interleaved. Same pill switch as All / Popular / Favorites, so it works on
    mobile too. */}
   <div className="resultTabsWrap">
    <div className="modeTabs resultTabs" role="tablist">
     <button type="button" role="tab" aria-selected={resultTab==="events"} className={resultTab==="events"?"active":""} onClick={()=>setResultTab("events")}>{t("Events")}</button>
     <button type="button" role="tab" aria-selected={resultTab==="places"} className={resultTab==="places"?"active":""} onClick={()=>setResultTab("places")}>{t("Places")}</button>
    </div>
   </div>
   {/* One filter card for whichever tab is active. The mode row is on both tabs —
    same position, same styling; only the first label changes ("All events" on the
    Events tab, "All places" on the Places tab). Everything else filters the active
    list, the dated results or the places, the same way. */}
   <div className="filterCard">
    {/* Two ways to look: everything nearby, or just the big ones (festivals, fairs, yearly favorites) from farther away. */}
    <div className="modeTabs" role="tablist">
     <button type="button" role="tab" aria-selected={resultTab==="places"?placeMode==="all":view==="all"} className={(resultTab==="places"?placeMode==="all":view==="all")?"active":""} onClick={()=>resultTab==="places"?setPlaceMode("all"):switchMode("all")}><span className="wideOnly">{t(resultTab==="places"?"All places":"All events")}</span><span className="narrowOnly">{t("All")}</span></button>
     <button type="button" role="tab" aria-selected={resultTab==="places"?placeMode==="big":view==="big"} className={(resultTab==="places"?placeMode==="big":view==="big")?"active":""} onClick={()=>resultTab==="places"?setPlaceMode("big"):switchMode("big")}>🔥 {t("Popular")}</button>
     <button type="button" role="tab" aria-selected={resultTab==="places"?placeMode==="fav":view==="fav"} className={(resultTab==="places"?placeMode==="fav":view==="fav")?"active":""} onClick={()=>resultTab==="places"?setPlaceMode("fav"):switchMode("fav")}>❤️ {t("Favorites")}</button>
    </div>
    {resultTab==="events"&&view==="big"&&<p className="modeNote">{t("What people near you are into: the most-loved, most-shared and biggest events.")}</p>}
    {resultTab==="events"&&view==="fav"&&<p className="modeNote">{t("What people near you are saving the most.")}</p>}
    <div className="fcTop">
     <div className="fcWhen">
      <div className="label">{t("When")}</div>
      {bigOnly&&resultTab==="events"?<div className="seg when two">{(view==="big"?[["today","Today"],["thisweekend","This weekend"]]:[["next7","Next 7 days"],["next30","Next 30 days"]]).map(([k,l])=><button key={k} className={bigRange===k?"active":""} onClick={()=>chooseBigRange(k)}>{t(l)}</button>)}</div>:
      <div className="seg when four">{RANGES.map(([k,l])=><button key={k} className={range===k?"active":""} onClick={()=>chooseRange(k)}>{k==="weekend"?t("Weekend"):t(l)}{k==="weekend"&&<small>{nextWeekendLabel(locale)}</small>}</button>)}
       {/* Any other day in the next three weeks */}
       <Dropdown value={/^\d{4}/.test(range)?range:""} ariaLabel={t("Pick a day")} align="right" triggerClass={`pickDay${/^\d{4}/.test(range)?" active":""}`}
        trigger={<><span>{/^\d{4}/.test(range)?dayLabel(range,"weekday",locale):t("Pick day")}</span><small>{/^\d{4}/.test(range)?dayLabel(range,"date",locale):"▾"}</small></>}
        options={upcomingDays().map(d=>({value:d,label:dayLabel(d,"full",locale)}))} onChange={v=>chooseRange(v)}/>
      </div>}
     </div>
     <div className={`filters${bigOnly&&resultTab==="events"?" two":""}`}>
      {bigOnly&&resultTab==="events"?<Dropdown label={t("Distance")} value={bigRadius} options={["10","15","25","50"].map(r=>({value:r,label:t("{n} mi",{n:r})}))} onChange={chooseBigRadius}/>
      :<Dropdown label={t("Distance")} value={radius} options={["10","15","25","50"].map(r=>({value:r,label:t("{n} mi",{n:r})}))} onChange={chooseRadius}/>}
      {(resultTab==="places"||!bigOnly)&&<Dropdown label={t("Time")} value={timeFilter} options={TIMES.map(x=>({value:x,label:x==="Any time"?t("Any"):t(x)}))} onChange={setTimeFilter}/>}
      <Dropdown label={t("Sort")} value={resultTab==="places"?"Nearest":sort} align="right" options={resultTab==="places"?[{value:"Nearest",label:t("Nearest")}]:[...(view==="big"?[{value:"Popular",label:t("Most popular")}]:[]),{value:"Nearest",label:t("Nearest")},{value:"Soonest",label:t("Soonest")}]} onChange={resultTab==="places"?()=>{}:setSort}/>
     </div>
    </div>
    <div className="fcSection">
     <div className="label">{t("What are you into?")}</div>
     {resultTab==="places"
      ?<div className="chips wrap even4"><button key="all" className={placeCats.length===0&&placePaid==="all"?"active":""} onClick={()=>{setPlaceCats([]);setPlacePaid("all")}}>{t("All")}</button>{PLACE_CATEGORIES.map(c=><button key={c.key} className={placeCats.includes(c.key)?"active":""} onClick={()=>setPlaceCats(x=>x.includes(c.key)?x.filter(y=>y!==c.key):[...x,c.key])}>{t(categoryLabel(c.key))}</button>)}<button key="free" className={placePaid==="free"?"active":""} onClick={()=>setPlacePaid(placePaid==="free"?"all":"free")}>{t("Free")}</button><button key="paid" className={placePaid==="paid"?"active":""} onClick={()=>setPlacePaid(placePaid==="paid"?"all":"paid")}>{t("Paid")}</button></div>
      :<div className="chips wrap even4">{CHIPS.map(c=><button key={c} className={((c==="All"?selected.length===0&&moreCount===0:selected.includes(c))?"active":"")+(t(c==="Arts & Theatre"?"Arts":c).length>=8?" long":"")} onClick={()=>toggleChip(c)}>{c==="Arts & Theatre"?<><span className="lg">{t("Arts & Theatre")}</span><span className="sm">{t("Arts")}</span></>:t(c)}</button>)}{hasWorth&&<button key="worth" className={worthOnly?"active":""} onClick={()=>setWorthOnly(w=>!w)}>★ {t("Worth going")}</button>}</div>}
    </div>
    {resultTab==="events"&&selected.includes("Kids")&&<div className="fcSection">
     <div className="label">{t("Kids' ages")}</div>
     <div className="chips wrap even6">{AGE_BANDS.map(([l,a,b])=><button key={l} title={t(l)} className={ageBands.includes(l)?"active":""} onClick={()=>setAgeBands(x=>x.includes(l)?x.filter(y=>y!==l):[...x,l])}><span className="lg">{t(l)}</span><span className="sm">{l==="All ages"?t("All ages|short"):`${a}–${b}`}</span></button>)}</div>
    </div>}
    {/* More filters is on both tabs: on Places only the Setting row shows (Drop-in /
     En Español / Seniors have no place data), and the badge counts Setting alone. */}
    <button className={`moreBtn${moreOpen||moreShown?" on":""}`} onClick={()=>setMoreOpen(o=>!o)} aria-expanded={moreOpen}><span>⚙ {t("More filters")}{moreShown?` (${moreShown})`:""}</span><span aria-hidden>{moreOpen?"▴":"▾"}</span></button>
    {moreOpen&&<div className="morePanel">
     <div className="moreRow"><span>{t("Setting")}</span><div className="seg setting">{SETTINGS.map(x=><button key={x} className={setting===x?"active":""} onClick={()=>setSetting(x)}>{t(x)}</button>)}</div></div>
     {resultTab==="events"&&<>
     <label className="toggle"><input type="checkbox" checked={dropIn} onChange={e=>setDropIn(e.target.checked)}/> {t("Drop-in")} <small>{t("no registration needed")}</small></label>
     <label className="toggle"><input type="checkbox" checked={spanish} onChange={e=>setSpanish(e.target.checked)}/> En Español</label>
     <label className="toggle"><input type="checkbox" checked={seniors} onChange={e=>setSeniors(e.target.checked)}/> {t("Seniors")} <small>{t("50+ programs")}</small></label>
     </>}
    </div>}
   </div>

   {resultTab==="events"&&<>
   {message&&<p className="notice">{t(message)}</p>}
   {soon&&!loading&&<div className="soon">
    <div className="soonIcon">📍</div>
    <h3>{t("GoToday is coming to {place} soon",{place:soon.place||t("your area")})}</h3>
    <p>{t("We're bringing local events to new cities every week: festivals, library programs, park activities, markets and more. We're not showing events here yet, but your area is on our list.")}</p>
    <p className="muted">{t("Right now GoToday covers South Florida (Miami-Dade, Broward and Palm Beach), Greater Orlando, Tampa Bay and New York City.")}</p>
    <div className="soonActions"><a className="btn primary" href="/create">{t("Post an event in your area")}</a><button type="button" className="btn ghost" onClick={()=>{setZip("");document.querySelector<HTMLInputElement>('input[data-zip]')?.focus();window.scrollTo({top:0,behavior:"smooth"})}}>{t("Try another ZIP")}</button></div>
   </div>}
   {!soon&&<div className="resultsHead"><div className="kicker">{t("NEAR {place}",{place:where}).toUpperCase()}</div><h2>{loading?t("Searching…"):view==="fav"?(shown.length===1?t("1 favorite near you"):t("{n} favorites near you",{n:shown.length})):view==="big"?(shown.length===1?t("1 popular event"):t("{n} popular events",{n:shown.length})):filtered.length===1?t("1 thing to do"):t("{n} things to do",{n:filtered.length})}</h2></div>}

   <div className="grid">{shown.map((e,i)=><EventCard key={e.id||e.title+i} e={e} href={detailHref(e)} showSaves={view==="fav"} actions={<>
    <a className="primary" href={detailHref(e)}>{t("View details")}</a>
    {e.id?.startsWith("db-")&&<SaveButton compact item={{id:e.id,title:e.title,date:e.date,venue:e.venue||e.city}}/>}
    {e.id&&<CalendarChoice compact id={e.id} base={`/events/${encodeURIComponent(e.id)}`}/>}
    <button type="button" className="share" title={t("Share")} onClick={()=>share(e)} aria-label={`${t("Share")}: ${e.title}`}>
     <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg><span className="shareTxt">{t("Share")}</span>
    </button>
   </>} />)}</div>
   {/* Quiet day (Phase 0, Pedro Dec 27, 2026): when today has fewer than three
    events within the set distance, after the visitor's filters, the home page
    suggests a place to go instead — "Nothing on today? Go here". Places only
    ever appear in this slot, never mixed among the event cards; the places are
    the same radius-filtered list the Places tab shows. All/Popular/Favorites
    and other days keep their own views. */}
   {!soon&&!loading&&view==="all"&&range==="today"&&filtered.length<QUIET_DAY_MAX_EVENTS&&places.length>0&&<div>
    <h2 style={{marginTop:28}}>{t("Nothing on today? Go here")}</h2>
    <p className="muted">{t("No events nearby today — these places are open and worth a visit.")}</p>
    <div className="grid">{places.slice(0,4).map(p=><PlaceCard key={p.slug} p={p} origin={placeOrigin||undefined}/>)}</div>
    <p className="placesMore"><a href={placeOrigin?`/places?${placeOrigin}&radius=${radius}`:`/places?radius=${radius}`}>{t("See all places")}</a></p>
   </div>}
   </>}
   {resultTab==="places"&&<div className="placesResults">
    {/* Same results heading as the Events side (kicker + count), not a hanging
     small label: the count lines up with the "35 things to do" heading. */}
    <div className="resultsHead"><div className="kicker">{t("NEAR {place}",{place:where}).toUpperCase()}</div><h2>{placeMode==="fav"?(placesShown.length===1?t("1 favorite place"):t("{n} favorite places",{n:placesShown.length})):(placesShown.length===1?t("1 place"):t("{n} places",{n:placesShown.length}))}</h2></div>
    {placesShown.length>0
     ?<div className="grid">{placesShown.map(p=><PlaceCard key={p.slug} p={p} origin={placeOrigin||undefined}/>)}</div>
     :<p className="notice">{t(placeMode==="fav"?"No favorite places yet.":"No places match that search.")}</p>}
    <p className="placesMore"><a href={placeOrigin?`/places?${placeOrigin}`:"/places"}>{t("See all places")}</a></p>
   </div>}
  </section>}
  {/* The location prompt lives outside the start section on purpose: a search
   flips hasPlace and unmounts that section, which used to close the prompt
   the instant it was submitted. It stays open, showing the tapped button's
   progress, until the results land. */}
  {promptOpen&&<div className="promptOverlay" role="dialog" aria-modal="true" aria-label={t("See events near you")} onClick={closePrompt}>
   <div className="promptCard" onClick={e=>e.stopPropagation()}>
    <button type="button" className="promptClose" aria-label="Close" onClick={closePrompt}>×</button>
    <h3>{t("See events near you")}</h3>
    <p>{t("Enter your ZIP code or use your location to see real events near you.")}</p>
    <form onSubmit={ev=>{ev.preventDefault();submitPrompt()}}>
     <input inputMode="numeric" autoComplete="postal-code" maxLength={5} aria-label={t("ZIP code")} value={promptZip} onChange={e=>{setPromptZip(e.target.value.replace(/\D/g,""));if(promptErr)setPromptErr("")}} placeholder={t("ZIP code")} disabled={promptBusy!==null}/>
     <button type="submit" disabled={promptBusy!==null}>{promptBusy==="zip"?<><span className="spin" aria-hidden/>{t("Searching…")}</>:t("Search")}</button>
    </form>
    {promptErr&&<p className="locErr" role="alert">{promptErr}</p>}
    <button type="button" className="locate" disabled={promptBusy!==null} onClick={()=>{if(promptBusy)return;setPromptBusy("loc");useLocation(closePrompt)}}>{promptBusy==="loc"?<><span className="spin" aria-hidden/>{t(loading&&coords?"Finding events near you…":"Finding your location…")}</>:"📍 "+t("Use my location")}</button>
   </div>
  </div>}
  {toast&&<div className="toast" role="status">{toast}</div>}
 </main>
}
