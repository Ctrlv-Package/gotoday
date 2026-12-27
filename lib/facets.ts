// One consistent reading of "what is this event" for the filter chips, whatever the source.
// Sources label things very differently (libraries: "Tween (8-12)", "Performances - Dance, Concerts &
// Theater"; city calendars: "Arts & Theatre" on a farmers market; Instagram: "Kids" on a 5K walk), so the
// chips can't trust raw tags. Facets come from the title and description first, then from tags that mean
// something reliable.

export type Facet="Family"|"Kids"|"Adults"|"Music"|"Arts & Theatre"|"Sports"|"Free"|"Paid"|"Outdoor"|"Indoor"|"Big events";
type In={title:string;desc?:string;tags?:string[];category?:string;genre?:string;source?:string;venue?:string;ageMin?:number|null;ageMax?:number|null;isFree?:boolean;priceText?:string};

const has=(re:RegExp,...xs:(string|undefined)[])=>xs.some(x=>!!x&&re.test(x));

const MUSIC=/\b(music|concerts?|concierto|jazz|blues|band|orchestra|symphony|philharmonic|choir|chorus|choral|sing(ing|-?along)?|songs?|dj|tunes|guitar|piano|ukulele|violin|drums?|drumming|daiko|karaoke|open mic|recital|mariachi|salsa night|hip[- ]hop|reggae|rock|opera)\b/i;
const ARTS=/\b(art|arts|artists?|artwork|paint(ing)?|draw(ing)?|sketch|crafts?|crafting|exhibit(ion)?|gallery|museum|theat(re|er)|musical|ballet|dance|dancing|film|movies?|cinema|screening|poetry|poets?|sculpt\w*|pottery|ceramics?|photograph\w*|perler|beading|knit\w*|crochet|sewing|quilt\w*|mola|alebrije|mural|comedy|improv|puppet\w*|calligraphy|origami|watercolor|creative writing)\b/i;
const ART_TAGS=/^(arts? & cultural|exhibit|crafting\/makers|arts & crafts|performances|art|theat(re|er)|dance)$|^performances/i;
const SPORTS=/\b(sports?|football|soccer|baseball|softball|basketball|volleyball|tennis|pickleball|golf|hockey|lacrosse|rugby|cricket|swim(ming)?|aquatics?|5k|10k|fun run|run|running|race|marathon|triathlon|bike|biking|cycling|ride|yoga|zumba|pilates|fitness|workout|boot ?camp|karate|martial arts|taekwondo|jiu[- ]?jitsu|boxing|kayak\w*|paddle\w*|skate\w*|sluggers|tee[- ]?ball|t-ball|bowling|archery|fishing|walk(ing)? club)\b/i;
const NOT_SPORTS=/\b(board games?|video games?|gaming|minecraft|trivia)\b/i;
const KIDS=/\b(kids?|children'?s?|child|toddlers?|bab(y|ies)|infants?|preschool(ers)?|pre-k|storytimes?|story time|tweens?|teens?|youth|junior|jr\.?|lil|little ones|homeschool|camp|lego|perler|minecraft|sensory (play|bins?|time|story ?time|friendly story\w*))\b/i;
const KID_TAGS=/^(kids|children|toddlers|preschool|babies|tweens?|teens?|young adult|storytime|story time|tween \(|children \(|youth)/i;
const FAMILY=/\b(famil(y|ies)|all ages|everyone|kids|children|parents?|festivals?|fests?|fairs?|parades?|carnivals?|halloween|trunk[- ]or[- ]treat|pumpkin|egg hunt|movie night|movie in the park|open house|celebration|block party|oktoberfest|bow ?wow|ween|boo|costume|dogs?|pets?|petting zoo|pony|zoo|petting|picnic|santa|tree lighting|fireworks)\b/i;
const KID_EVENT=/\b(trunk[- ]or[- ]treat|trick[- ]or[- ]treat\w*|egg hunts?|petting zoo|pony rides?|santa|pumpkin patch|bounce houses?|face painting|kids?'? (zone|area|corner|activities)|children'?s (activities|area)|puppet\w*|story ?time|magic show|character meet)\b/i;
// What makes an "open to everyone" listing a family outing (not a lecture or recital that anyone may attend).
// Animated / family films shown at movie nights.
const KIDS_MOVIE=/\b(disney|pixar|dreamworks|illumination|toy story|coco|frozen|moana|encanto|inside out|minions|despicable me|shrek|kung fu panda|zootopia|lilo|finding (nemo|dory)|(the )?incredibles|paw patrol|bluey|trolls|the lion king|aladdin|the little mermaid|beauty and the beast|ratatouille|monsters,? inc|wall-?e|luca|elemental|turning red|onward|hotel transylvania|the super mario bros|spider-?verse|the wild robot|boss baby|madagascar|ice age|how to train your dragon|the grinch|charlie brown|it'?s the great pumpkin|hocus pocus|casper|kids'? movie|family movie|animated|rated (g|pg)(?!-?13)|\((g|pg)\))\b/i;
// A municipal service, not an outing: a drop-off, collection, disposal or
// recycling run is a chore the city runs, not a family outing — even when its
// title carries a festive word ("Christmas Tree Recycling", "Holiday Tree
// Chipping"). The event's own name is the verified fact; an inferred
// Family/Kids tag must not override it. A title that names its audience
// itself ("Family Recycling Day", "Kids Recycling Workshop") keeps it, and so
// does a stated kid age range or a title that is plainly a celebration
// ("Recycling Festival") rather than a chore.
const CIVIC_SERVICE=/\b(recycl\w*|drop[- ]?offs?|disposal|shred\w*|chipp\w*|mulch\w*|hazardous waste|e-?waste|bulk (trash|pickup|items?|waste)|document (destruction|shredding)|food distribution|household hazardous|trash (pickup|collection|disposal))\b/i;
const CIVIC_CELEBRATION=/\b(festivals?|fests?|fairs?|parades?|carnivals?|celebrations?|expo)\b/i;
/** True when the title names a civic drop-off/service chore and names no
 *  audience for it: the listing is a municipal service, not a family outing. */
export function civicServiceEvent(e:{title?:string;ageMax?:number|null}):boolean{
 const t=e.title||"";
 return CIVIC_SERVICE.test(t)&&!CIVIC_CELEBRATION.test(t)&&!has(KIDS,t)&&!has(/\b(famil(y|ies))\b/i,t)&&!(e.ageMax!=null&&e.ageMax<=17);
}
const FAMILY_OUTING=/\b(festivals?|fests?|fairs?|parades?|carnivals?|halloween|trunk[- ]or[- ]treat|trick[- ]or[- ]treat(?:ing)?|toys?|pumpkins?|egg hunt|movie|movies|picnic|open house|block party|celebration|holiday|tree lighting|santa|games?|bingo|crafts?|lego|magic|puppets?|circus|zoo|animals?|nature|garden|beach|park|playtime|play|music in the park|concert in the park|fireworks)\b/i;
const FAMILY_TAGS=/^(family|families)$/i;
const ADULT=/\b(adults?|21\+|18\+|seniors?|older adults|55\+|50\+|wine|beer|brew(ery|ing)?|cocktails?|margarita|happy hour|bar crawl|pub|networking|career|job fair|resume|medicare|retirement|wealth|investing|taxes|estate planning|book club|singles|ladies night|date night|drag (brunch|show|queens?|bingo|night)|r-rated|rated r\b|mature audiences|explicit|burlesque|bottomless|mimosas?|hookah|sports bar|nfl sunday ticket|monday night football)\b/i;
const ADULT_TAGS=/^(adults?|adult \(|new adults|older adults|seniors|21\+|18\+)/i;

/** The listing says it costs money: a "Paid" mark (the flyer reading found a price), a price, or a $ amount. */
export function isPaid(e:In){
 const tags=e.tags||[];
 if(tags.some(t=>/^paid$/i.test(t.trim())))return true;
 // A title that says FREE outweighs a ticketing site's fee field (Ticketmaster lists $1–2 fees on free shows).
 const words=`${e.title||""} ${e.desc||""}`;
 if(/(^|[\s:–-])free\b/i.test(e.title||"")&&!/\$\s?[1-9]/.test(words))return false;
 const txt=`${e.title||""} ${e.priceText||""} ${e.desc||""}`;
 return /\$\s?[1-9]\d*(\.\d\d)?\b/.test(txt)&&!/\$\s?\d+[^.]{0,40}\b(parking|donation|suggested|optional|raffle|food|drinks?|vendors?)\b/i.test(txt)&&!/\bfree (admission|entry|event)\b/i.test(txt);
}

/** Ages inferred only from a bare "Kids" label are a guess (5–11), not information. */
export function cleanAges(e:In):{ageMin?:number;ageMax?:number}{
 const min=e.ageMin??undefined,max=e.ageMax??undefined;
 if(min===5&&max===11&&!has(/\b(ages?|grades?|years? old|school[- ]age|elementary)\b/i,e.title,e.desc)&&!(e.tags||[]).some(t=>/children \(|school/i.test(t)))return{};
 if(min===0&&max===99)return{};
 return{ageMin:min,ageMax:max};
}

/** The kids' age range an event is for, as far as we can tell: stated ages first, then words in the title
 *  ("toddler", "teen"...). null = no age given, so it's for kids of any age (a family festival, chalk art day). */
export function kidAgeRange(e:In):[number,number]|null{
 const {ageMin,ageMax}=cleanAges(e);
 if(ageMin!=null||ageMax!=null)return[ageMin??0,ageMax??17];
 const t=e.title||"";
 if(/\b(bab(y|ies)|infants?|toddlers?|lapsit|lap sit)\b/i.test(t))return[0,3];
 if(/\b(preschool(ers)?|pre-?k|storytimes?|story time)\b/i.test(t))return[0,5];
 if(/\btweens?\b/i.test(t))return[10,12];
 if(/\bteens?\b/i.test(t))return[13,17];
 return null;
}

/** Indoors or outdoors, from what the event is (a 5K, a festival) first, then where it is. undefined = can't tell. */
const OUT_WHAT=/\b(5k|10k|fun run|run(ning)?|walk(athon)?|race|trot|dash|marathon|triathlon|parade|fireworks|festival|fest|fair|carnival|farmers market|market|pumpkin patch|hayrides?|trunk[- ]or[- ]treat|block party|egg hunt|food trucks?|movie (in|at) the park|moonlight movie|kayak\w*|paddle\w*|bike ride|fishing|camping|hike|hiking|nature walk|outdoors?|picnic|beach clean ?up|car show|golf|soccer|baseball|softball|flag football|regatta|boat parade)\b/i;
const OUT_WHERE=/\b(park|parks|beach|trail|garden|gardens|farm|stables|lake|nature (area|center|preserve)|natural area|preserve|amphithea\w*|pier|marina|campground|field|fields|plaza|promenade|boulevard|blvd|street|stadium|ranch|ranches|sanctuary|pool|splash pad|zoo|outdoors?|town center|shopping center|outlet center|marketplace|artisan market)\b/i;
const IN_WHERE=/\b(building|level \d\w*|floor|library|branch|museum|theat(re|er)|gallery|auditorium|room|indoors?|studio|mall|arena|hall|center|centre|church|school|cinema|bowling|skating rink|ice rink)\b/i;
export function settingFor(e:{title?:string;venue?:string;source?:string;desc?:string}):"Indoor"|"Outdoor"|undefined{
 const t=e.title||"",v=e.venue||"";
 if(/\bindoors?\b/i.test(t))return"Indoor";
 if(/\b(in the park|at the park|outdoors?)\b/i.test(t))return"Outdoor";
 // "The Polar Express: Interactive Storytime @ Duke Park": the title puts it in a park.
 if(/(@|\bat)\s+[\w'’ .-]{0,30}\bpark\b(?!\s*(branch|library|community center|recreation center|rec center))/i.test(t))return"Outdoor";
 // The write-up says so: "Outdoor movie screening", "under the stars", "bring lawn chairs".
 if(/\boutdoor (movie|screening|concert|event|festival|market|show)|\bunder the stars\b|\bbring (your )?(lawn )?chairs\b|\bbring (a )?blankets?\b/i.test(e.desc||""))return"Outdoor";
 // A library's branch named for its neighborhood ("Roland Park", "Highlands") is the library building; only a lawn,
 // garden, courtyard or pavilion puts a library program outside.
 const libSrc=/library|libraries/i.test(e.source||"");
 const lib=libSrc?!/\b(lawn|garden|courtyard|patio|pavilion|amphithea\w*|outdoors?|outside|trail|beach)\b/i.test(v):!/\bpark\b/i.test(v)&&/\b(library|branch)\b/i.test(v);
 if(OUT_WHAT.test(t)&&!(lib&&!/\b(outdoors?|garden|nature walk|in the park)\b/i.test(t)))return"Outdoor";
 // The write-up names the market even when the title doesn't ("Yuletide Carolers" at the
 // "Holiday Artisan Market"): a market is outdoors, unless the venue is a building. A
 // town/shopping/outlet center is an open-air place, not a building, so it doesn't block —
 // and OUT_WHERE above already calls those Outdoor. A community/recreation center does block.
 if(!lib&&/\bmarket\b/i.test(e.desc||"")&&!/\b(building|library|branch|museum|theat(re|er)|gallery|auditorium|room|studio|mall|arena|hall|church|school|cinema)\b/i.test(v)&&!/\b(community|recreation|cultural|senior|youth) center\b/i.test(v))return"Outdoor";
 if(lib)return"Indoor";
 if(libSrc&&/\b(lawn|garden|courtyard|patio|pavilion|amphithea\w*|outdoors?|outside|trail|beach)\b/i.test(v))return"Outdoor";
 // A street address as the venue ("835 NE 132 Street") says nothing about indoors or out.
 // (A street address as the venue — "835 NE 132 Street", "900 Bass Lake Road" — says nothing either way; a building,
 // level or room inside one is indoors: "Charles Street Building, Level 2A".)
 if(!/^\d+\s/.test(v)&&OUT_WHERE.test(v)&&!/\b(arena|theat(re|er)|museum|mall|building|level|floor|room|suite|lobby)\b/i.test(v))return"Outdoor";
 if(/\b(in the park|at the park|outdoors?)\b/i.test(t))return"Outdoor";
 if(IN_WHERE.test(v)||IN_WHERE.test(t))return"Indoor";
 return undefined;
}

// City, town and parks sources (not libraries, Ticketmaster or round-up accounts that repost anyone's events).
// A government source: a city, town, village, township, borough, county, or parks & recreation department. Their public
// events are family-friendly unless they say otherwise. Venues, bars, restaurants, business districts and libraries are
// not: they have to say so (a "Wynwood" sports-bar post or a drag brunch is not a family event).
/** Places built for families: everything they run is fine to bring kids to unless it says adults. */
export const FAMILY_SOURCE=(s?:string)=>!!s&&/children'?s museum|kids'? museum|marbles kids|explore & more|great explorations|\bzoo\b|aquarium|science (center|centre)|nature center|discovery (center|museum)|museum of (natural history|science)/i.test(s)&&!/ticketmaster/i.test(s);
export const CITY_SOURCE=(s?:string)=>!!s&&!/^ticketmaster|library|libraries|players|theat(er|re)|visitors|history center|museum|cultural council|gulfstream park|\bmall\b|\bshops\b/i.test(s)&&/^(city|town|township|village|borough|municipality|county|state|commonwealth) of\b|\bcounty\b|\bparks\b|\bparks (and|&) rec|\brecreation\b|\bnyc parks\b|^(the )?(city|town|village|township|borough)\b|\b(city|town|village|township|borough)( of [\w .'-]+)?( · instagram)?$/i.test(s);

// Ticket/admission rules ("Children 2 and older must have a ticket", "Kids under 3 free on a lap") say who needs a
// ticket, not who the event is for, so they never make an event a Kids or Family event.
const POLICY=/\b(tickets?|admission|admitted|on (a|an adult'?s?|their parent'?s?) lap|regardless of age|must (be accompanied|have|purchase)|accompanied by)\b/i;
// "No one under 18 admitted", "Children under 13 are not admitted", "Adults only": not for kids, wherever it's listed.
// ("No children under 3" still welcomes older kids, so the cut-off has to be 13 or more.)
const noKids=(d:string)=>/\badults only\b|\b(guests|attendees|patrons|everyone) must be (18|21)\b/i.test(d)||
 [...d.matchAll(/\b(?:no (?:one|children|kids|minors) under (?:the age of )?(\d+)|(?:children|kids|minors|guests|patrons)[^.]{0,30}under (?:the age of )?(\d+)[^.]{0,20}(?:not|won'?t be) (?:be )?(?:admitted|allowed|permitted))/gi)].some(m=>Number(m[1]||m[2])>=13);
const aboutText=(d:string)=>d.split(/(?<=[.!?])\s+/).filter(x=>!(POLICY.test(x)&&/\b(child(ren)?|kids?|infants?|bab(y|ies)|ages?|minors?|everyone|all patrons)\b/i.test(x))).join(" ");
/** The write-up names a charge ("requires a $5 entry fee", "$10 per person") and the title doesn't say free. */
export function feeInText(e:{title?:string;desc?:string;priceText?:string}){
 return !/(^|[\s:–-])free\b/i.test(e.title||"")&&/\$\s?[1-9]\d*[^.]{0,25}\b(per (person|child|adult|car|family)|admission|entry|tickets?|wristband|each|pp)\b/i.test(`${e.desc||""} ${e.priceText||""}`);
}
export function facetsFor(e:In):Facet[]{
 // Ticketmaster's text is the venue's notes (parking, memberships, ticket rules), not about the show: its own
 // category, the title and stated ages decide there.
 const tags=e.tags||[],t=e.title||"",d=e.source==="Ticketmaster"?"":aboutText((e.desc||"").slice(0,600)),text=`${t} ${d}`;
 const {ageMin,ageMax}=cleanAges(e);
 const tagHas=(re:RegExp)=>tags.some(x=>re.test(x.trim()));
 const out=new Set<Facet>();

 // Music / Arts / Sports: title first, then description, then trustworthy tags.
 if(has(MUSIC,t)||(has(MUSIC,d)&&!has(/\b(no music|music (is )?not)\b/i,d))||tagHas(/concerts|music/i))out.add("Music");
 const marketish=/\b(market|bazaar|sale|garage|fair|expo|walk|run|5k|giveaway|food distribution|drive)\b/i.test(t);
 if(has(ARTS,t)||tagHas(ART_TAGS)||(e.category==="Arts & Theatre"&&!marketish&&(e.source==="Ticketmaster"||out.has("Music")||has(ARTS,d))))out.add("Arts & Theatre");
 if(out.has("Music")&&e.source==="Ticketmaster")out.add("Arts & Theatre");
 if(!has(NOT_SPORTS,t)&&(has(SPORTS,t)||tagHas(/^sports$/i)||e.category==="Sports"))out.add("Sports");

 // Who it's for.
 const adultOnly=(ageMin!=null&&ageMin>=18)||noKids(e.desc||"");
 const kidAges=ageMax!=null&&ageMax<=17;
 // Ticketmaster titles are performer/show names, not event descriptions: a "Baby", "Jr."
 // or "Lil" there is usually the act (Wheeler Walker Jr., Cry Baby Tour), not a kids'
 // event. For those titles only the stronger kid words count; a real Ticketmaster family
 // show still qualifies through its Family category (kidEvent below) or a stated age range.
 // Other sources' titles are event names, so their kid words count as before — except a
 // "Jr." that is plainly a name suffix (", Jr." after a name, or a trailing "Jr"): that is
 // never a kids' event, for any source (James Kimmel, Jr.; a Perry, Jr. Branch library).
 // "Junior" as its own word (Junior Friends) and a leading "Jr." (Jr. Chef Academy) still
 // count, because there the word means junior.
 const titleWithoutNameTrap=t.replace(/\b(bab(y|ies)|junior|jr\.?|lil)\b/gi,"");
 const titleWithoutJrSuffix=t.replace(/,\s*jr\.?(?=[\s,]|$)/gi,"").replace(/\s+jr\.?$/gi,"").replace(/\bjr\.?(?=\s*(&|and\b|trio|band|quartet|quintet|sextet|orchestra|ensemble|group|duo|\+))/gi,"");
 const titleKids=has(KIDS,t)&&!(e.source==="Ticketmaster"?!has(KIDS,titleWithoutNameTrap):!has(KIDS,titleWithoutJrSuffix));
 // A teens + adults program (tags "Young Adult (12-18)" + "Adult (19+)", or ages 12 to adult) isn't Kids from a tag or
 // a word in its description. In a description, "Jr." / "Lil" are people's names (Frank Santos Jr., D.H. Hill Jr.
 // Library, JR Fennell), never a sign the event is for children.
 const grownUp=(ageMin==null||ageMin>=12)&&(((ageMax==null||ageMax>=18)&&tagHas(/^(new |all )?adults?\b|^seniors?\b|^older adults\b|^50\+|^55\+/i))||(ageMin!=null&&ageMax!=null&&ageMax>=19));
 const dk=d.replace(/\b(jr|lil)\b\.?/gi," ");
 const kids=!adultOnly&&(kidAges||/^to do with kids/i.test(e.source||"")||titleKids||(((tagHas(KID_TAGS)&&!tagHas(/^local$/i))||(has(KIDS,dk)&&!has(ADULT,t)))&&!grownUp));
 // Big family events (festivals, open houses, Halloween, "all ages") are great for kids too.
 // Kids = made for children, or built around things children come for (trick-or-treating, egg hunt, petting zoo,
 // Santa…). A market, plant sale, exhibit or block party that families may attend is Family, not Kids.
 const kidEvent=!adultOnly&&!has(ADULT,t)&&(has(KID_EVENT,t)||has(KID_EVENT,d)||(e.source==="Ticketmaster"&&e.category==="Family"));
 // An animated family movie (Toy Story, Coco, a Disney/Pixar/DreamWorks title, rated G or PG) is a kids' event.
 // The family-film title has to be the event's own title, or the description has to say Disney / Pixar / DreamWorks /
 // rated G or PG / animated ("Beyond Aladdin: The Thousand and One Nights on Film" is an art-film series, not Aladdin).
 const kidsMovie=!adultOnly&&has(/\b(movies?|films?|screening|cinema|movie night|movie in the park|outdoor movie)\b/i,`${t} ${d}`)&&(has(KIDS_MOVIE,t)||has(KIDS_MOVIE,d)&&has(/\b(disney|pixar|dreamworks|illumination|animated|family (film|movie))\b|\brated (g|pg)\b|\((g|pg)\)/i,d));
 // A civic drop-off/service chore is not a family outing, whatever the
 // source's tags or the festive words in its title say (see civicServiceEvent).
 const civic=civicServiceEvent({title:t,ageMax});
 if((kids||kidEvent||kidsMovie)&&!civic)out.add("Kids");
 // Family = fine to bring the kids. Adult-themed titles never count; city and parks events count
 // unless they say otherwise; libraries and Ticketmaster have to say so.
 const adultish=has(ADULT,t);
 if(!adultOnly&&!adultish&&!civic&&(kids||has(FAMILY,t.replace(/\b(all ages|everyone)\b/gi," "))||(has(/\b(all ages|everyone)\b/i,t)&&(kidEvent||has(FAMILY_OUTING,t)))||tagHas(FAMILY_TAGS)&&!tagHas(ADULT_TAGS)||(tagHas(/^everyone$|^all ages$/i)&&(kidEvent||has(FAMILY_OUTING,t)))||has(/\b(famil(y|ies)|kids|children)\b/i,d)||(has(/\ball ages\b/i,d)&&has(FAMILY_OUTING,t))||((CITY_SOURCE(e.source)||FAMILY_SOURCE(e.source))&&!has(ADULT,d)&&!out.has("Music")&&!/\b(theat(er|re)|playhouse|stage|cabaret)\b/i.test(String((e as any).venue||""))&&!/\b(meeting|commission|board|council|workshop|seminar|class)\b/i.test(t))))out.add("Family");
 // A big free-for-all family outing — a festival, fair, parade, carnival, holiday celebration, Trunk or Treat, tree
 // lighting — is great for kids too, so it's Kids as well, unless it's for adults (wine/beer, 21+, "adults") or a
 // grown-up business fair (job, career, college, resource, health, housing, wedding, business, expo).
 if(out.has("Family")&&!out.has("Kids")&&!adultOnly&&!adultish&&!grownUp&&!civic
  &&has(/\b(festivals?|fests?|fair|parades?|carnivals?|celebrations?|day of the dead|d[ií]a de (los )?muertos|trunk[- ]or[- ]treat|trick[- ]or[- ]treat|halloween|boo bash|egg hunt|tree lighting|lights? up|holiday (party|celebration|festival|parade|village)|winter wonderland|snow ?fest|block party|family (day|fun day|night)|fun day|luau|touch[- ]a[- ]truck|spring fling|fall fest|harvest|pumpkin|santa|christmas|hanukkah|menorah|kwanzaa|three kings|fourth of july|july 4|independence day|fireworks|movie (night|in the park))\b/i,t)
  &&!has(/\b(job|career|college|university|resource|health|wellness|benefits|housing|vendor|wedding|bridal|real estate|business|employment|hiring|expo|trade|art fair|antiques?|car show|gun|cannabis|beer|wine|spirits|brew|cocktail|whiskey|tequila|oktoberfest|film|shorts|cinema|plants?|orchids?|bonsai|garden club|poetry|public notice)\b/i,t)
  &&!has(ADULT,d.slice(0,400)))out.add("Kids");
 // A stage production (a community theater's play at a city venue, "Presented by Curtain Call Playhouse") isn't a family
 // event because a city calendar lists it or tags it "Family/Kids": it has to say kids/family or be a kids' show itself.
 // A performing-arts center is a theater for this rule even when its name carries no "theater" word
 // ("Broward Center for the Performing Arts" — Death Becomes Her, Dec 2026: an adult musical tagged Family).
 {const where=`${String((e as any).venue||"")} ${e.source||""}`;
  const production=(/\b(playhouse|players|repertory|theat(er|re)|performing arts)\b/i.test(where)&&!/library|libraries|youth|kids|children|junior|\bjr\b|tada|school/i.test(where)&&e.source!=="Ticketmaster")
   ||/\bpresented by\b[^.]{0,60}\b(playhouse|players|theat(er|re) company|repertory|productions)\b/i.test(d);
  if(production&&!kidAges&&!has(KIDS,t)&&!has(KID_EVENT,t)&&!kidsMovie&&!has(/\b(famil(y|ies)|kids|children|all ages)\b/i,d)){out.delete("Kids");out.delete("Family")}}
 if(isBigEvent(e as any))out.add("Big events");
 if(adultOnly||has(ADULT,t)||tagHas(ADULT_TAGS)||(ageMin!=null&&ageMin>=13&&!kidAges))out.add("Adults");

 // Free: said so, or a public community event from a city, county, parks department or library that
 // mentions no price, tickets or fees (those are free in practice). Ticketed venues never count.
 const gov=/^(city|town|village) of\b|county\b|\bparks\b|parks & rec|library|libraries|nyc parks/i.test(e.source||"");
 const priced=/\$\s?\d|\btickets?\b|\badmission\b|\bfees?\b|\bcost\b|\bprice\b|\bpurchase\b|\bpaid\b|\bper person\b/i.test(`${t} ${e.desc||""}`);
 // A movie night in a public park from a city, parks department or arts park, with no price mentioned, is free.
 const parkMovie=!priced&&(gov||/\bparks?\b|artspark|recreation|\brec\b/i.test(e.source||""))&&has(/\b(movie|film|cinema)s?\b/i,t)&&has(/\b(park|lawn|amphitheat(er|re)|green|under the stars|outdoor|field|plaza|beach|pier)\b/i,`${t} ${(e as any).venue||""} ${d}`);
 // The title says so ("FREE Record release show", "Free Family Movie Night") — not "gluten-free" or "kids eat free".
 const freeTitle=/(^|[\s:–(\[-])free\b(?![- ](style|agent|form|lance|dom|range|play\b))/i.test(t)&&!/\b(gluten|sugar|dairy|alcohol|smoke|tax|fee|cruelty|hands)[- ]free\b|\beat(s)? free\b|\bfree (with|for kids with) (purchase|paid|adult)/i.test(t);
 // A listing that shows a price isn't free, whatever a "no price mentioned" guess would say.
 // A stated cost that isn't "free" ("Varies", "Fees apply", "See website") means it isn't free, even without a $ amount.
 const pt=(e.priceText||"").trim(),costNotFree=!!pt&&!/\bfree\b|no (cost|charge)/i.test(pt)&&!/(^|[\s:–-])free\b/i.test(t);
 // The write-up names a charge ("This fundraising event requires a $5 entry fee", "$10 per person"): not Free, even when
 // the feed marks it free (unless the title itself says free).
 const feeSaid=feeInText(e);
 const paid=isPaid(e)||costNotFree||feeSaid;
 const freeSaid=/\bfree (admission|entry|to attend|and open to (the|all)|for (all|everyone|the public|families|kids|children))\b|\b(admission|entry) is free\b|\bno (cost|charge|admission)\b|\bat no cost\b/i.test(`${t} ${e.desc||""}`);
 // Shows at a city theater or civic center (musicals, plays, concerts, galas) are usually ticketed: no "free" guess for them.
 const showLike=/\b(musical|the musical|play|theat(er|re)|broadway|concert|symphony|orchestra|ballet|opera|recital|comedy|comedian|gala|dinner|tribute|live in concert|performance|presents|on stage|productions?|tour)\b/i.test(t);
 // Eating and drinking out (a brunch, a dinner, a sports bar, bottomless anything, "book your seating") isn't free just
 // because a feed says so: only when the listing itself says free.
 const dine=diningNotFree(e);
 // A community festival out in public — a dog fest at a town center, a fall festival in a park, a street fair — is free
 // to walk into unless something says otherwise: no price, no "$", no tickets/admission/registration fee, not from a
 // ticketing site, not a gala or a ticketed show.
 const publicFest=out.has("Kids")&&out.has("Family")&&!showLike&&!priced&&e.source!=="Ticketmaster"&&!/eventbrite|ticket|etix|universe|showclix/i.test(String(e.source||""))
  &&has(/\b(festivals?|fests?|fair|parades?|carnivals?|celebrations?|block party|fun day|family day|trunk[- ]or[- ]treat|tree lighting|lights? up|egg hunt|day of the dead|d[ií]a de (los )?muertos|touch[- ]a[- ]truck|movie (night|in the park))\b/i,t)
  &&!has(/\$\s?\d|\b(tickets?|admission|entry fee|cover charge|per person|wristbands?|pre-?sale|early bird|vip|gala|registration fee|\bfee\b)\b/i,`${t} ${d}`)
  &&!tagHas(/^(tickets|paid)$/i);
 // A market at a town center, marketplace or plaza is free to walk into on the same reasoning —
 // generalises publicFest beyond its title words: the place says free, not the event's name
 // ("Yuletide Carolers" is carolers, not a festival word, but the Holiday Artisan Market is).
 const communityMarket=communityMarketFree(e);
 if(!dine&&(!paid&&(e.isFree||tagHas(/^free$/i)||freeTitle||freeSaid||parkMovie||publicFest||communityMarket)||!paid&&(gov&&!showLike&&e.source!=="Ticketmaster"&&!priced&&!tagHas(/^tickets$/i))))out.add("Free");
 // Paid and the setting are facets like the rest, so the chips, the detail badges
 // and search all read the same answer: a listing that costs money is Paid (never
 // Free at the same time — `paid` above already excludes free titles), and the
 // indoor/outdoor reading comes from settingFor, not from raw tags.
 if(paid)out.add("Paid");
 const setting=settingFor({title:t,venue:e.venue,source:e.source,desc:e.desc});
 if(setting)out.add(setting);
 return[...out];
}

/** A brunch, dinner, tasting, sports-bar or reservation listing that doesn't itself say "free" — never labeled Free. */
export function diningNotFree(e:{title?:string;desc?:string|null;source?:string}):boolean{
 const t=e.title||"",x=`${t} ${String(e.desc||"").slice(0,600)}`;
 if(!/\b(brunch|dinner|lunch(eon)?|breakfast|tasting|prix[- ]fixe|bottomless|mimosas?|happy hour|drink specials?|wine (night|pairing)|sports bar|watch (every|the) game|nfl sunday ticket|monday night football|drag (brunch|show)|reservations?|book (now|a table|your (table|seat|seating))|seatings?|per person|menu)\b/i.test(x))return false;
 if(/(^|[\s:–-])free\b/i.test(t)&&!/\b(gluten|dairy|sugar|alcohol)[- ]free\b|\beats? free\b/i.test(t))return false;
 if(/\bfree (admission|entry|to attend|event|community|for (all|everyone|the public|families))\b|\b(admission|entry) is free\b|\bno cover\b/i.test(x))return false;
 // City and parks pancake breakfasts and community dinners are still free when the city says so via its own feed.
 if(CITY_SOURCE(e.source)&&!/\b(reservations?|book (now|a table)|per person|menu|seatings?)\b/i.test(x))return false;
 return true;
}

/** A public community market at a town center, marketplace, plaza or similar open place — free to
 *  walk into unless something says otherwise: no price, no tickets, not a ticketed show, not a
 *  meal out. The place says free, not the event's name, so it also covers events whose titles
 *  carry no festival word ("Yuletide Carolers" at the Holiday Artisan Market). */
export function communityMarketFree(e:In):boolean{
 if(e.source==="Ticketmaster")return false;
 const t=e.title||"",d=e.desc||"";
 // No price anywhere, no tickets/admission/fee named.
 if(/\$\s?\d|\btickets?\b|\badmission\b|\bfees?\b|\bcost\b|\bprice\b|\bpurchase\b|\bpaid\b|\bper person\b/i.test(`${t} ${d}`))return false;
 // Not a ticketed show (a musical, play, concert, gala) and not a meal out.
 if(/\b(musical|the musical|play|theat(er|re)|broadway|concert|symphony|orchestra|ballet|opera|recital|comedy|comedian|gala|dinner|tribute|live in concert|performance|presents|on stage|productions?|tour)\b/i.test(t))return false;
 if(diningNotFree(e))return false;
 // The venue or the source is a town center, a market, or a plaza.
 return /\b(town center|shopping center|outlet center|marketplace|artisan market|farmers? market|flea market|plaza|town square)\b/i.test(`${e.venue||""} ${e.source||""}`);
}

/** The last-resort cost call, made at ingest after the reader, the community-market rule and
 *  enrichment have all had their chance (lib/sources/instagram.ts). A stated price, a named fee
 *  or an explicit not-free reading settles it as Paid. A verified Free — the reader or enrichment
 *  said free, the text says free, or a confident rule (facetsFor) fires — stays Free with no
 *  warning. Only when nothing anywhere said what it costs does the event default to Free,
 *  flagged as assumed: the detail page then says so and asks the reader to confirm with the
 *  organizer, instead of the card pretending Paid. */
export function resolveCost(e:In):{isFree:boolean;freeAssumed:boolean}{
 if(isPaid(e)||feeInText(e)||(e.tags||[]).some(t=>/^paid$/i.test(t.trim())))return{isFree:false,freeAssumed:false};
 if(e.isFree===true||facetsFor(e).includes("Free"))return{isFree:true,freeAssumed:false};
 return{isFree:true,freeAssumed:true};
}

/** Big events: the once-a-season community happenings worth a drive (festivals, fairs, parades, carnivals, yearly
 *  family days, holiday celebrations, trunk-or-treats, tree lightings, fireworks). Not weekly programs, not ticketed
 *  shows (Ticketmaster), not job/resource fairs, not library classes unless the library itself calls it a festival. */
const BIG=/\b(festivals?|fests?|fair|carnivals?|parades?|expo|block party|fireworks|tree lighting|holiday lighting|menorah lighting|day for children|children'?s day|kids'? day|family (fun )?day|fun day|trunk[- ]or[- ]treat|spooktacular|boo bash|monster mash|halloween (bash|bonanza|extravaganza|party in the park|festival)|egg hunt|eggstravaganza|oktoberfest|art walk|artwalk|food truck (rally|invasion|festival)|jamboree|extravaganza|fiesta|hoedown|founders'? day|heritage day|community day|movie in the park|concert in the park|pumpkin patch|winter wonderland|snow day|santa'?s? (village|parade|arrival|workshop)|light show|harvest (fest|festival|celebration)|diwali|lunar new year|plant (sale|affair)|state fair|county fair)\b/i;
/** The same title test for the database (PostgreSQL writes word edges as \\y). */
export const BIG_SQL=BIG.source.replace(/\\b/g,"\\y");
const NOT_BIG=/\b(job|career|resource|college|vendor|hiring|health insurance|benefits|employment|book|science fair project|application|registration|meeting|workshop|class|seminar|webinar|info session|planning|vendors? wanted|call for|contest|awards?|judging|business|networking|chamber|day off|camp)\b/i;
export function isBigEvent(e:{title?:string;desc?:string;tags?:string[];source?:string;recurrence?:string|null}){
 const t=e.title||"",tags=e.tags||[];
 if(e.source==="Ticketmaster"||e.recurrence)return false;
 if(NOT_BIG.test(t))return false;
 const library=/library/i.test(e.source||"");
 if(/\b(sun|mon|tues|wednes|thurs|fri|satur)days?\s+(block party|fun ?day)\b/i.test(t))return false;   // a weekly thing (NoBe Sunday Block Party)
 if(tags.some(x=>/^(fair\/festival|festivals?)$/i.test(x.trim())))return true;   // the organizer calls it a festival
 return !library&&BIG.test(t);
}

/** Placeholder or empty labels some calendars send ("Event Category Here", "Uncategorized"): never shown or kept. */
export const junkTag=(t:string)=>/^\s*(event category( here)?|category( here)?|uncategorized|no category|default|tbd|tba|n\/a|none|null|undefined|test|tag ?\d*|select( a)? category)\s*$/i.test(t||"");

/** Semantic badge colors, ONE shared mapping for the detail page and the cards, so a
 *  tag looks the same everywhere. Each color matches the tag's meaning: Paid is
 *  amber/gold (money), Family is blue, Outdoor is teal (nature — distinct from Free's
 *  green), Indoor is a warm stone neutral, Adults is slate, Music is pink, Sports is
 *  orange, Arts is fuchsia. Free stays green, Kids/ages stay purple, past stays red.
 *  All are light tints with dark text, so they read on the light theme the app uses
 *  (the app has no dark mode). Unknown labels get "" (the plain grey badge). */
const BADGE_CLASS:Record<string,string>={
 free:"free",paid:"paid",kids:"age",family:"family",adults:"adults",
 outdoor:"outdoor",indoor:"indoor",music:"music",sports:"sports",
 arts:"arts","arts & theatre":"arts",
};
export function badgeClass(label:string):string{
 const l=label.trim().toLowerCase();
 if(/^ages?\b/.test(l))return "age";
 return BADGE_CLASS[l]||"";
}

/** The detail page's one badges row, as pure data so it can be tested: every tag in
 *  one place, in display order — Free or Paid (never both), ages, Kids, Family,
 *  Adults, Outdoor/Indoor, category — plus a past marker for ended events. The page
 *  renders each label with t(); unknown keys (ages text) pass through unchanged.
 *  Classes keep the row's existing styles, extended by badgeClass: Free green,
 *  Paid amber, ages/Kids purple, Family blue, Outdoor teal, Indoor stone, past red. */
export function detailBadges(input:{isFree:boolean;facets:Facet[];ages?:string;category?:string;ended?:boolean;dayPassed?:boolean}):{label:string;cls:string}[]{
 const free=input.isFree||input.facets.includes("Free");
 const out:{label:string;cls:string}[]=[];
 if(free)out.push({label:"Free",cls:"b free"});
 else if(input.facets.includes("Paid"))out.push({label:"Paid",cls:"b paid"});
 if(input.ages)out.push({label:input.ages,cls:"b age"});
 // Ages already say it's for kids ("Ages 5–11"), so the Kids badge stays off then.
 if(input.facets.includes("Kids")&&!input.ages)out.push({label:"Kids",cls:"b age"});
 if(input.facets.includes("Family"))out.push({label:"Family",cls:"b family"});
 if(input.facets.includes("Adults"))out.push({label:"Adults",cls:"b adults"});
 if(input.facets.includes("Outdoor"))out.push({label:"Outdoor",cls:"b outdoor"});
 if(input.facets.includes("Indoor"))out.push({label:"Indoor",cls:"b indoor"});
 if(input.category&&!["Local","Family"].includes(input.category)){
  const c=badgeClass(input.category);
  out.push({label:input.category,cls:c?`b ${c}`:"b"});
 }
 if(input.ended)out.push({label:input.dayPassed?"This date has passed":"Ended earlier today",cls:"b past"});
 return out;
}

/** The cost mark every event carries: Free when it is free, Paid otherwise —
//  never both, never neither. An event is one or the other, even when the
//  reader never stored a price (a paid event with no amount is still paid). */
export function costLabel(isFree:boolean,facets:Facet[]):"Free"|"Paid"{
 return (isFree||facets.includes("Free"))?"Free":"Paid";
}

/** The card chip row: the detail page's badges, minus the cost tag — the card
 *  image overlay already states Free/Paid, so repeating it in the row would
 *  say the cost twice. DISPLAY ONLY: the input facets are not touched, so the
 *  Paid/Free filters (which read e.facets) keep working. Classes are the bare
 *  color class (no "b " prefix) so the row uses the card's .tags span styles. */
export function cardBadges(input:{isFree:boolean;facets:Facet[];ages?:string;category?:string}):{label:string;cls:string}[]{
 return detailBadges(input)
  .filter(b=>b.label!=="Free"&&b.label!=="Paid")
  .map(b=>({label:b.label,cls:b.cls.replace(/^b\s*/,"")}));
}

/** The word lists behind the facets, for search: a query word matches the facet even
 *  when the word itself isn't in the listing text (an event at Flamingo Gardens is
 *  Outdoor; a $24 listing is Paid). The JS patterns are for the client-side matcher;
 *  the SQL sources are the same patterns with \b rewritten as \y for Postgres ~*. */
const sqlSrc=(re:RegExp)=>re.source.replace(/\\b/g,"\\y").replace(/'/g,"''");
export const FACET_WORD_SQL:Record<string,string>={
 kids:sqlSrc(KIDS),family:sqlSrc(FAMILY),music:sqlSrc(MUSIC),arts:sqlSrc(ARTS),
 sports:sqlSrc(SPORTS),adults:sqlSrc(ADULT),
 outdoor:`(${sqlSrc(OUT_WHAT)}|${sqlSrc(OUT_WHERE)})`,indoor:sqlSrc(IN_WHERE),
};
export const FACET_WORD_JS:Record<string,RegExp>={
 kids:KIDS,family:FAMILY,music:MUSIC,arts:ARTS,sports:SPORTS,adults:ADULT,
 outdoor:new RegExp(`(${OUT_WHAT.source}|${OUT_WHERE.source})`,"i"),indoor:IN_WHERE,
};
/** Query words that name a facet, after the client's stemming (norm() turns
 *  "families" into "familie" and "sports" into "sport") and the server's plain
 *  split — both spellings map to the same facet word. */
export const FACET_WORD_KEY:Record<string,string>={
 kid:"kids",kids:"kids",family:"family",familie:"family",families:"family",
 adult:"adults",adults:"adults",art:"arts",arts:"arts",theatre:"arts",theater:"arts",
 music:"music",sport:"sports",sports:"sports",paid:"paid",free:"free",
 outdoor:"outdoor",indoor:"indoor",
};
const HIDE=/^(local|library|parks|tickets|free|drop-in|in-person|indoor|outdoor|family|families|everyone|all ages|kids|seniors|adults?|new adults|older adults.*|adult \(.*|young adult.*|tweens?.*|teens?|children.*|toddlers|preschool|babies.*|special populations|event category here|special events?|outreach|information table.*|ages?\b.*|grades?\b.*|\d+\s*(?:-|–|to)\s*\d+\s*(?:years?|yrs?|months?)?.*|\d+\s*\+|(?:pre-?k|k)\s*(?:-|–)\s*\d+.*|infants?.*|elementary.*|middle school.*|high school.*)$/i;
export function displayTags(e:In,facets:Facet[]){
 const seen=new Set<string>(),out:string[]=[];
 const SHORT:Record<string,string>={"Arts & Theatre":"Arts"};
 for(const f of facets)if(f!=="Free"&&f!=="Family"&&f!=="Kids"&&f!=="Adults"&&f!=="Big events"&&!(f==="Arts & Theatre"&&facets.includes("Music"))){const x=SHORT[f]||f;if(!seen.has(x)){seen.add(x);out.push(x)}}
 for(const raw of e.tags||[]){const x=raw.trim();if(!x||x.length>22||HIDE.test(x)||/\(/.test(x)||seen.has(x)||/^(arts & theatre|sports|music|arts? & cultural|crafting\/makers|clubs & groups)$/i.test(x))continue;seen.add(x);out.push(x)}
 return out;
}
