// When two listings are the same real-world event (one card on the home page).
// The same event reaches us from a city calendar, the city's Instagram, round-up accounts and Ticketmaster, under
// slightly different titles ("Boo Bash" / "Boo Bash at ArtsPark", "Trunk-Or-Treat (Residents Only)" / "Villains vs.
// Superheroes Trunk or Treat"). Merging two different events is worse than showing one twice, so every rule needs the
// same day, and the looser rules need more agreement (same start time, same town, no conflicting place).
import {isGenericVenue} from "./places";

export type CardLike={title:string;desc?:string;date:string;time?:string;venue?:string;city?:string;source?:string;distanceMiles?:number;lat?:number|null;lng?:number|null};

const STOP=new Set(["the","and","of","a","at","in","on","for","with","to","annual","city","town","village","free","fl","event","events","day","night",
 "only","residents","resident","presents","present","join","us","our","your","2025","2026","2027","2028","edition","fun","family","community","celebration"]);
export const words=(t:string)=>new Set(t.toLowerCase().replace(/&/g," and ").replace(/[^a-z0-9]+/g," ").split(" ").filter(w=>w.length>2&&!STOP.has(w)));
const place=(x?:string)=>String(x||"").toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9]+/g," ").trim();
export const town=(x?:string)=>String(x||"").toLowerCase().replace(/^ft\.?\s/,"fort ").replace(/,.*$/,"").trim();
const flat=(t:string)=>t.toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9]+/g,"");
export const isIg=(e:{source?:string})=>/ · Instagram$/.test(e.source||"");
const partOf=(t:string)=>/^(opening|closing) reception|^vip\b|\bpreview\b|after ?party|pre-?show|meet (and|&) greet|costume contest/i.test(t);
const organizer=(e:CardLike)=>String(e.source||"").replace(/ · Instagram$/,"").toLowerCase();

// Event words too ordinary to identify one event by themselves.
const COMMON=new Set(["halloween","festival","christmas","holiday","holidays","market","concert","celebration","party","movie","movies","craft","crafts","crafternoon","storytime","spooky","pumpkin","pumpkins","parade","trunk","treat","costume","contest","dance","music","family","families","kids","children","toddler","toddlers","weekend","saturday","sunday","monday","tuesday","wednesday","thursday","friday","special","annual","holiday","summer","autumn","winter","spring","harvest","carnival","festive","show","series","program","workshop","class","classes","event","events","social","night","nights","tournament","league","library","birthday","anniversary","opening","grand","presents","presenting","featuring","halloweentown","october","november","december","fiesta","bash","block","street","downtown","community","outdoor","indoor","sports","games","gaming","reading","author","book","books","movie","screening","festivities","fundraiser","charity","benefit","gala","awards","holidays","trick","treating","haunted","house","yoga","fitness","farmers","artisan","vendors","vendor"]);
const PLACE_WORDS=new Set(["park","parks","center","centre","library","branch","regional","community","recreation","complex","field","fields","stadium","arena","plaza","square","church","school","elementary","middle","high","county","city","town","village","beach","lake","lakes","north","south","east","west","central","memorial","civic","cultural","senior","athletic","sports","hall","theater","theatre","museum","gardens","garden","downtown","street","avenue","boulevard","island","florida"]);
/** Two named places that differ ("Pine Island Park" vs "Central Park") mean two events, whatever the titles say. */
function placesConflict(a:CardLike,b:CardLike,miles?:number|null){
 if(miles!=null&&miles<0.25)return false;   // one spot on the map under two names ("Seminole Hard Rock Hotel" / "Hard Rock Live")
 // One organizer, two spot names: a library's site says "Ridgewood Public Library", its own Instagram says "Maple Ave
 // Lawn"; a museum's site says "East Building, Studios", its Instagram names the museum. Same organization, same day.
 // Only the site + its own Instagram: two branches of one library system in one feed stay two places.
 if(organizer(a)&&organizer(a)===organizer(b)&&isIg(a)!==isIg(b))return false;
 // The room vs the building: "Alexis & Jim Pugh Theater" posted by the Dr. Phillips Center, listed elsewhere at
 // "Dr. Phillips Center for the Performing Arts". A venue that is the other listing's organizer is the same place.
 {const oa=place(organizer(a)),ob=place(organizer(b)),va=place(a.venue),vb=place(b.venue);
  if((oa.length>=6&&vb&&(vb.includes(oa)||oa.includes(vb)))||(ob.length>=6&&va&&(va.includes(ob)||ob.includes(va))))return false}
 // A post whose title names the other listing's venue ("…at the Whimsical and Historic Bonnethouse Museum" posted by
 // Downtown Fort Lauderdale, next to Bonnet House's own "Holiday Magic Whimsical Wonderland") is at that venue.
 {const names=(v?:string)=>place(v).split(" ").filter(w=>w.length>=5&&!PLACE_WORDS.has(w));
  const says=(x:CardLike,y:CardLike)=>{const n=names(y.venue),ft=flat(x.title);return n.length>0&&n.every(w=>ft.includes(w))};
  if(says(a,b)||says(b,a))return false}
 const ga=isGenericVenue(a.venue,a.city,a.source),gb=isGenericVenue(b.venue,b.city,b.source);
 if(ga||gb)return false;
 // A street ("SW 2nd St", "Riverwalk SW 2nd St", "100 SE 3rd Ave") names an area, not a venue: a festival along a street
 // and the park on that street aren't two places.
 const street=(v?:string)=>/\b(n|s|e|w|ne|nw|se|sw)?\.?\s*\d+(st|nd|rd|th)?\s+(st|street|ave|avenue|blvd|boulevard|rd|road|way|ter|terrace|dr|drive|ct|court|pl|place|ln|lane)\.?$/i.test(String(v||"").trim());
 if(street(a.venue)||street(b.venue))return false;
 const pa=place(a.venue),pb=place(b.venue);
 if(pa===pb||pa.includes(pb)||pb.includes(pa))return false;
 const fa=pa.replace(/ /g,""),fb=pb.replace(/ /g,"");if(fa.includes(fb)||fb.includes(fa))return false;   // "deHoernle" / "de Hoernle"
 // One place, two names ("Countess de Hoernle Park" / "Countess deHoernle Spanish River Athletic Complex"): a shared
 // distinctive name word is the same place; generic words (park, center, library…) don't count.
 const name=(x:string)=>new Set(x.split(" ").filter(w=>w.length>=5&&!PLACE_WORDS.has(w)));
 const na=name(pa),nb=name(pb);for(const w of na)if(nb.has(w))return false;
 return true;
}

export function sameEventCard(a:CardLike,b:CardLike,W:(e:CardLike)=>Set<string>=e=>words(e.title)){
 if(a.date!==b.date||partOf(a.title)!==partOf(b.title))return false;   // an opening reception isn't a copy of its exhibit
 const wa=W(a),wb=W(b);let hit=0;for(const x of wa)if(wb.has(x))hit++;
 const fa=flat(a.title),fb=flat(b.title),contains=fa.length>=4&&fb.length>=4&&(fa.includes(fb)||fb.includes(fa));
 const timesOk=!a.time||!b.time||a.time===b.time,sameTime=!!a.time&&a.time===b.time;
 // (a) Same start time at the same venue, titles overlapping.
 if(sameTime&&place(a.venue)&&place(a.venue)===place(b.venue)&&(hit>=1||contains))return true;
 // (a2) One listing's text names the other's event: a post titled "a house of fright" whose caption says
 // "Join us for FREE at Driftwood Fright Night", next to the city's "Driftwood Fright Night" — same day, same town.
 {const named=(x:CardLike,y:CardLike)=>{const n=String(y.title||"").trim();return n.length>=10&&words(n).size>=2&&String(x.desc||"").toLowerCase().includes(n.toLowerCase())};
  if(timesOk&&!!town(a.city)&&town(a.city)===town(b.city)&&(named(a,b)||named(b,a)))return true}
 // (c) One source, one time, one title cut off ("Halloween Spooktacular Yard Decorating Contest Aw…").
 if(a.source===b.source&&a.time===b.time&&!placesConflict(a,b)&&fa.length>=10&&fb.length>=10&&(fa.startsWith(fb)||fb.startsWith(fa)))return true;
 // (f) A festival listed by the city at 4 PM and posted at 3 PM: one title contains the other, same town, starts within
 // 90 minutes, two different listers (one a post or a listing without a real place).
 {const mins=(t?:string)=>t?Number(t.slice(0,2))*60+Number(t.slice(3,5)):NaN,dt=Math.abs(mins(a.time)-mins(b.time));
  const st=!!town(a.city)&&town(a.city)===town(b.city);
  if(!timesOk&&dt<=90&&st&&contains&&Math.min(fa.length,fb.length)>=10&&(organizer(a)!==organizer(b)||isIg(a)!==isIg(b))
   &&(isIg(a)||isIg(b)||isGenericVenue(a.venue,a.city,a.source)||isGenericVenue(b.venue,b.city,b.source))&&!placesConflict(a,b))return true}
 if(!timesOk)return false;
 const sameTown=!!town(a.city)&&town(a.city)===town(b.city);
 // Near: the same town, or (towns differ or unknown) within a mile and a half of each other on the map.
 // Two towns' events are never "near" just because they're a similar distance from the person searching.
 const miles=a.lat!=null&&a.lng!=null&&b.lat!=null&&b.lng!=null?Math.hypot((a.lat-b.lat)*69,(a.lng-b.lng)*69*Math.cos(a.lat*Math.PI/180)):null;
 const bothTowns=!!town(a.city)&&!!town(b.city);
 const near=sameTown||(miles!=null?miles<1.5:!bothTowns&&typeof a.distanceMiles==="number"&&typeof b.distanceMiles==="number"&&Math.abs(a.distanceMiles-b.distanceMiles)<1);
 // (g) An organization's own post that names no place gets the account's home town (a theater company in Davie posting
 // its run at Willow Theatre in Boca). The exact same distinctive title on the same day, within 40 miles, is that event.
 {const noPlace=(x:CardLike)=>isIg(x)&&(!x.venue||place(x.venue)===place(organizer(x)));
  if(!near&&fa===fb&&fa.length>=15&&(noPlace(a)!==noPlace(b))&&(miles==null||miles<40)&&timesOk)return true}
 // (i) Two listers, same town, the very same title words in another order or punctuation ("Elf Jr. Youth Theater
 // Production" / "Youth Theater Production of Elf Jr"; "Dr. Seuss's How the Grinch…" / "Dr. Seuss' How the Grinch…"
 // at ImaginOn, the children's theatre's home): a distinctive title is one event, whichever building name each uses.
 {const twoL=organizer(a)!==organizer(b)||isIg(a)!==isIg(b),rare=[...wa].filter(x=>!COMMON.has(x)&&!PLACE_WORDS.has(x)).length;
  if(sameTown&&twoL&&wa.size>=3&&rare>=2&&wa.size===wb.size&&hit===wa.size)return true}
 // (j) A game listed twice at one arena ("Providence College Friars Mens Basketball vs. Fairfield University Stags…" /
 // "Providence College Men's Basketball vs. Fairfield Stags…"): same venue, each side shares a name, same gender.
 {const sides=(t:string)=>{const m=t.split(/\s+(?:vs\.?|v\.|versus|at)\s+/i);return m.length===2?m.map(s=>words(s)):null};
  const sa=sides(a.title),sb=sides(b.title),womens=(t:string)=>/\b(women'?s|womens|lady|ladies)\b/i.test(t);
  const share=(x:Set<string>,y:Set<string>)=>[...x].some(w=>y.has(w)&&!COMMON.has(w)&&!["mens","men","basketball","football","hockey","soccer","baseball","volleyball","college","university"].includes(w));
  if(sa&&sb&&place(a.venue)&&place(a.venue)===place(b.venue)&&womens(a.title)===womens(b.title)&&share(sa[0],sb[0])&&share(sa[1],sb[1]))return true}
 // (l) Two listers, same area, the same main title before a colon ("Tides & Tidings: A Family Holiday Celebration on
 // Biscayne Bay" / "Tides and Tidings: Holiday by the Bay"), at least two distinctive words in it.
 {const head=(t:string)=>t.includes(":")?words(t.split(":")[0]):null,ha=head(a.title),hb=head(b.title);
  const twoL=organizer(a)!==organizer(b)||isIg(a)!==isIg(b);
  if(twoL&&near&&ha&&hb&&ha.size>=2&&ha.size===hb.size&&[...ha].every(w=>hb.has(w))&&[...ha].filter(w=>!COMMON.has(w)).length>=2&&!placesConflict(a,b,miles))return true}
 if(!near||placesConflict(a,b,miles))return false;
 // (c2) One listing cut the title off ("The Carpenters Songbook - A Live Celebrati") — any two listers, same area.
 if(fa.length>=15&&fb.length>=15&&(fa.startsWith(fb)||fb.startsWith(fa)))return true;
 // (b) A post (Instagram) about an event listed elsewhere: same area, titles mostly match.
 if(isIg(a)||isIg(b)){
  const small=Math.min(wa.size,wb.size);
  if(!small?contains:contains||(hit>=Math.min(2,small)&&hit/small>=0.6))return true;
 }
 // (d) Same town, same start time, from two different listers (one of them a post or a listing without a real
 // place), sharing at least two meaningful title words: "Trunk-Or-Treat (Residents Only)" by the city and
 // "Villains vs. Superheroes Trunk or Treat" by its parks account, both 6 PM.
 // (e) A post about a named event at the same spot: "Hollyweird Halloween" / "Hollyweird Festival" at Downtown Hollywood.
 // One shared word is enough only when it's a rare name (not "halloween", "festival"…) and the place agrees.
 const samePlace=(!!place(a.venue)&&place(a.venue)===place(b.venue))||(miles!=null&&miles<0.25);
 if((isIg(a)||isIg(b))&&samePlace){for(const x of wa)if(wb.has(x)&&x.length>=6&&!COMMON.has(x)&&!PLACE_WORDS.has(x))return true}
 const twoListers=organizer(a)!==organizer(b)||isIg(a)!==isIg(b);
 // (h) Two listers, same town, same start time, one title inside the other, and one venue name inside the other (the
 // building vs its hall): "HAMILTON" at "Jacksonville Center for the Performing Arts" and Ticketmaster's "Hamilton
 // (Touring)" at "…Performing Arts - Moran Theater", both 7:30 PM.
 {const pa=place(a.venue),pb=place(b.venue);
  if(sameTown&&sameTime&&twoListers&&contains&&Math.min(fa.length,fb.length)>=6&&pa.length>=6&&pb.length>=6&&(pa.includes(pb)||pb.includes(pa)))return true}
 const loose=isIg(a)||isIg(b)||isGenericVenue(a.venue,a.city,a.source)||isGenericVenue(b.venue,b.city,b.source);
 // (k) One organizer posting one event twice under two names, same start time, one of them without a real place:
 // "City of Lake Worth Beach Holiday Parade" (no place) and "Holiday Parade: A Sweet 60th Celebration in Candyland".
 if(sameTown&&sameTime&&!twoListers&&hit>=2&&(isGenericVenue(a.venue,a.city,a.source)||isGenericVenue(b.venue,b.city,b.source)))return true;
 if(sameTown&&sameTime&&hit>=2&&twoListers&&loose)return true;
 return false;
}
