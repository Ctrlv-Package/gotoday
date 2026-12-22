import {decodeEntities} from "../html";
import {settingFor,junkTag} from "../facets";
import {isGenericPicture} from "../pictures";
import {admissionForVenue,EXPLICIT_FREE,SEPARATE_TICKET} from "../venueAdmission";
import type { EventRecord } from "./types";
export const slug=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
export const stripHtml=(s:string)=>decodeEntities(s.replace(new RegExp("<script[^>]*>[\\s\\S]*?</script>","gi")," ").replace(new RegExp("<style[^>]*>[\\s\\S]*?</style>","gi")," ").replace(new RegExp("<[^>]+>","g")," ").replace(/&nbsp;|&#160;/g," ").replace(/&amp;/g,"&").replace(/&#39;|&apos;/g,"'").replace(/&quot;/g,'\"').replace(/\s+/g," ").trim());
/** HTML -> plain text that keeps paragraph breaks (stripHtml collapses all whitespace). */
export function richText(html:string){
 const marked=String(html||"").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/<\/(p|div|li|h\d)>|<br\s*\/?>/gi," \u00a7\u00a7 ");
 return stripHtml(marked).split("\u00a7\u00a7").map(x=>x.trim()).filter(Boolean).join("\n");
}
export const dedupeKey=(e:EventRecord)=>[slug(e.title),slug(e.venue),e.date].join("|");
export function dedupe(events:EventRecord[]){const seen=new Set<string>();return events.filter(e=>{const k=dedupeKey(e);if(seen.has(k))return false;seen.add(k);return true})}

// ---------- Age ranges ----------
// Audience labels from library feeds ("Preschool", "Tween (8-12)", "Older Adults (55+)") and
// phrases in text ("Ages 3-5", "ages 5 & up", "12-36 months", "grades K-5").
const LABEL_AGES:[RegExp,[number,number]][]=[
 [/\b(bab(y|ies)|infants?|lapsit)\b/i,[0,1]],[/\btoddlers?\b/i,[1,3]],[/\bpre-?school(ers)?\b/i,[3,5]],
 [/\b(school[- ]age|kids|children|youth|elementary)\b/i,[5,11]],[/\btweens?\b/i,[8,12]],[/\bteens?\b/i,[13,17]],
 [/\byoung adults?\b/i,[12,18]],[/\bnew adults?\b/i,[18,25]],[/\b(older adults?|seniors?|55\+)/i,[55,99]],
 [/\badults?\b/i,[18,99]],[/\b(everyone|all ages|famil(y|ies))\b/i,[0,99]]
];
export function textAgeRange(s:string):[number,number]|null{
 let m=s.match(/\b(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*months?\b/i);if(m)return[0,Math.max(1,Math.ceil(+m[2]/12))];
 // "ages 7-12", "aged 7-12", "kids 7 to 12", "for children 5–8", "7-12 year olds", "7 to 12 years old"
 m=s.match(/\b(?:ages?|aged|kids|children|youth|for)\s*(?:of\s*)?(\d{1,2})\s*(?:-|–|to|through)\s*(\d{1,2})\b(?!\s*(?:pm|am|p\.m|a\.m|:|\/))/i)
  ||s.match(/\b(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*(?:-\s*)?(?:year|yr)s?[- ]?olds?\b/i)||s.match(/\b(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*years?\s*(?:old|of age)\b/i);
 if(m&&+m[1]<=+m[2]&&+m[2]<=99)return[+m[1],+m[2]];
 m=s.match(/\b(?:ages?|aged)\s*(\d{1,2})\s*(?:\+|&\s*up|and up|and older|or older)/i);if(m)return[+m[1],99];
 m=s.match(/\b(?:ages?|aged|kids|children|for)\s*(\d{1,2})\s*(?:and|&)\s*(?:under|younger)\b/i);if(m)return[0,+m[1]];
 m=s.match(/\bgrades?\s*(k|\d{1,2})\s*(?:-|–|to|through)\s*(\d{1,2})\b/i);if(m)return[m[1].toLowerCase()==="k"?5:+m[1]+5,+m[2]+6];
 return null;
}
export function ageRange(e:EventRecord):[number,number]|null{
 const fromText=textAgeRange(e.title)||textAgeRange(e.desc||"");
 if(fromText)return fromText;
 // Labels: explicit "(8-12)" / "(55+)" inside a label wins over the generic label meaning.
 let lo=99,hi=-1,allAges=false;
 for(const t of e.tags||[]){
  if(/\b(everyone|all ages|famil(y|ies))\b/i.test(t)&&!/\(\d/.test(t)){allAges=true;continue} // "Families" = kids welcome, not an age
  const n=t.match(/\((\d{1,2})\s*[-–]\s*(\d{1,2})\)/),p=t.match(/\((\d{1,2})\+\)/);
  let r:[number,number]|undefined=n?[+n[1],+n[2]]:p?[+p[1],99]:LABEL_AGES.find(([rx])=>rx.test(t))?.[1];
  if(r){lo=Math.min(lo,r[0]);hi=Math.max(hi,r[1])}
 }
 if(hi<0&&/\b(story ?time|toddler|preschool)\b/i.test(e.title))return[0,5];
 if(hi<0)return allAges?[0,99]:null;
 return[lo,hi];
}
export const isAllAges=(e:EventRecord)=>(e.tags||[]).some(t=>/\b(everyone|all ages|famil(y|ies))\b/i.test(t))||/\ball ages\b/i.test(e.desc||"");

// ---------- Discovery rules ----------
// "Is this something a normal person might decide to go do?" Rules look at the TITLE and TAGS,
// not boilerplate descriptions ("registration required", "ages 3-5" are not reasons to reject).
const EVENT_TITLE=/\b(festival|fest|fair|concert|show|performance|celebration|celebrate|heritage|holiday|halloween|trunk[- ]or[- ]treat|parade|carnival|market|movie|film|screening|exhibit(ion)?|author|story ?time|storytelling|open house|block party|fireworks|jazz|symphony|orchestra|comedy|theat(re|er)|puppet|magic|dance party|tournament|game night)\b/i;
// Post text or notices read as an event title ("Dear Neighbors", "We hope you will join us TOMORROW…",
// "Maintenance Alert", "Shop Local. Play Along. Win!").
const CAPTION=/^(dear |we hope|we('re| are) (so )?(excited|thrilled|happy)|join us (tomorrow|today|this)|don['’]?t (miss|forget)|did you know|have you (signed|registered|heard)|reminder|friendly reminder|save the date\b|thank you\b|thanks to|happy (birthday|anniversary|friday|monday|holidays?)\b|mark your calendars?|calling all\b|attention\b|just \d+ (more )?days?|only \d+ (more )?days?|\d+ days? (until|left)|maintenance alert|road (work|closure)|traffic (alert|advisory)|service alert|weather (alert|update)|why i love|meet (our|the) (new|team|staff)|now hiring|we'?re hiring|apply now|congratulations)|\b(shop local\. play along|survey|government week|proclamation)\b|!\s*$(?<=win!\s*)/i;
const ANNOUNCEMENT=/^(labor day|patriot day|memorial day|veterans'? day|thanksgiving( day| holiday)?|christmas( day| eve| holiday)?|new year'?s( day| eve)?|independence day|martin luther king.*day|presidents'? day|juneteenth|columbus day|indigenous peoples'? day|good friday|election day|rosh hashanah|yom kippur)$|\b(closed|closure|office hours|registration (opens|closes|deadline)|deadline|applications? (due|open)|no school|early release|contest registration)\b/i;
// City calendars list their holidays as all-day markers ("Day After Thanksgiving", "Day Before
// Thanksgiving") — no venue, no time, no description beyond "Official <city> event." They are
// closure days, not events, and they recur every year (Weston's calendar already lists
// "Day After Thanksgiving" for Nov 26, 2027). The match is the BARE marker only: a real happening
// the day after a holiday names itself ("Day After Thanksgiving 5K", "Black Friday Sale").
const DAY_AROUND_HOLIDAY=/^day (after|before) (labor day|patriot day|memorial day|veterans'? day|thanksgiving( day)?|christmas( day| eve)?|new year'?s( day| eve)?|independence day|martin luther king.*day|presidents'? day|juneteenth|columbus day|indigenous peoples'? day|good friday|election day|rosh hashanah|yom kippur)\W*$/i;
// Closure and hours notices carry the signal in the description, not the title ("Government Center
// Closed All Day", "Facilities remain closed", "will operate on regular hours"). The signal can sit
// past the first 200 characters (Stranahan House: "…will be closed November 26–27…" at ~215), so
// this reads further than the election rule below. Notice language, not event language: a real
// event's description mentions hours only in passing. Two traps, pinned by golden cases:
// "Registration is closed" is about a full class, not a closed venue (Laser Engraving 101), and
// a venue "closed for renovations" is not the event's venue when the event moved (a story time
// relocated to the Goethe-Institut) — so "closed for" is deliberately NOT in this list.
const CLOSURE_NOTICE=/\b(closed all day|remains? closed|will be closed|are closed|'re closed|is closed|closed today|re-?opens? tomorrow|operate[sd]? on regular hours|open for limited hours|(is|will be|remains?) open on the day (after|before))\b/i;
const REGISTRATION_CLOSED=/registrations?\s+(is|are|remains?|was|were)\s+closed/gi;
// A description that is nothing but a closure notice ("Closed.") under a holiday title is a
// closure day, not an event (Norwood Park Thanksgiving Holiday, Nov 27, 2026: the title is not
// a bare "Day After" marker and "Closed." matches none of the closure phrases above). A real
// happening never has a one-word "Closed." description, and the holiday in the title is what
// makes it a closure day rather than a cancelled session.
const HOLIDAY_TITLE=/\b(labor day|patriot day|memorial day|veterans'? day|thanksgiving|christmas|new year'?s|independence day|martin luther king.*day|presidents'? day|juneteenth|columbus day|indigenous peoples'? day|good friday|election day|rosh hashanah|yom kippur)\b/i;
const BARE_CLOSED=/^\W*(closed|closed today|closed for (the )?(holiday|day)|closed (for|on) (thanksgiving|christmas|new year'?s|independence day|memorial day|labor day|juneteenth|veterans'? day|columbus day|martin luther king.*day|presidents'? day|good friday|election day)|we'?re closed|we are closed)\W*$/i;
const MEETING=/\b(board|commission|committee|council|hearings?|advisory|code enforcement|magistrate|zoning|budget|bargaining|public meeting|town hall|pre-?bid|special meeting|workshop session|state of the (?:city|town|county|village|county)(?: address)?|chat with a planner|(?:girl|boy|cub) scout troop \d+|troop \d+|public (?:forums?|input|comment|information session|hearing)|charter (?:amendments?|review)|ballot (?:questions?|measures?|initiatives?)|referendum|bond (?:referendum|forum)|community input|listening session|visioning|master plan|comprehensive plan|redistricting|rate increase)\b/i;
const PASSIVE=/\b(grab[- ](?:and|&|n)[- ]go|information table|take (?:it )?(?:and|&) make|take[- ]home craft|photo op|word search|display (?:case|table)|coloring station|self[- ]guided|seed library|month$)\b/i;
// Tags that mark a real happening even when a Grab & Go / Class tag is also present.
const STRONG_TAG=/\b(fair\/festival|performances|exhibit|speaker|author events|movie|story time)\b/i;
const SERVICE=/\b(esl|english (?:cafe|café|conversation|class(?:es)?|lessons?|practice)|(?:beginners?|intermediate|advanced|spanish|french)\s+(?:english\s+)?caf[eé]|caf[eé]\s*[-–]?\s*(?:beginner|intermediate|advanced)|as a second language|conversation (?:group|club|practice)|citizenship|naturalization|vita\b|tax (?:help|assistance|prep)|ged\b|test prep|sat\/act|tutor(?:ing)?|homework help|reading practice|resume|job (?:prep|search|help|seekers?)|career (?:coach|help|counsel|assistance)|tech help|device help|mobile device|ask us anything|one[- ]on[- ]one|1 on 1|support (?:group|meeting)|nami\b|al-?anon|alcoholics|narcotics|grief|caregiver|blood pressure|health screening|medicare|legal (?:aid|help|clinic)|notary|passport|dmv\b|exemption|proctor|meeting room|study room|early voting|voting site|election site|polling|volunteer orientation|mentoring program|rentals?|reservations?|permits?|for non-?profit groups|primitive camping|shelter rental|bulky (?:item|waste|trash)|(?:garbage|trash|recycling|leaf|brush|yard waste|bulk) (?:pick-?ups?|collections?|(?:cart|bin)s? removals?)|street sweeping|social work(?:er)? intern|open (?:office )?hours|book donations?|donations? (?:accepted|drop-?off))\b/i;
const FITNESS=/\b(zumba|yoga|tai chi|pilates|hiit|insanity|fitness|aerobics|cardio|chair exercise|strength (?:and|&) balance|strength training|boot ?camp|meditation|mindfulness|stretch(ing)?|ageless grace|pickleball lessons?)\b/i;
// Skill-building courses (languages, computers, office software, finance, test prep) and
// multi-session courses. One-off arts/crafts/kids classes are NOT rejected.
const SKILL_COURSE=/\b(english|spanish|french|italian|german|portuguese|mandarin|grammar|conversational|computer|microsoft|excel|powerpoint|word processing|android|iphone|ipad|internet|browser|windows \d|cyber ?security|coding|artificial intelligence|\bai\b|digital (?:literacy|journey)|budget(ing)?|financial|parliamentar\w*|college prep|brainfuse)\b/i;
const MULTI_SESSION=/\b(\d+[- ](?:week|part|session)s?|sessions|course)\b/i;
const INSTRUCTION=/\b(academy|league|practice|open gym|after[- ]school|orientation|certification|training|clinic|lessons?|instructional|registration|enrollment)\b/i;

const CAMPUS=/\b(advising|advisors? (hours|drop-?in)|drop-?in (advising|hours|tutoring)|tutoring|study (strategies|skills|session|hall)|honou?r cords?|cord distribution|commencement rehearsal|(university|campus|student|off-campus) housing|housing (selection|fair|application)|dissertation|thesis|prospectus|(oral|final) defen[cs]e|qualifying exam|faculty senate|faculty (and|&) staff|staff (training|development|appreciation)|for (faculty|staff|employees)|(students|employees|faculty|staff) only|info(rmation)? session|financial aid|registrar|transcripts?|syllabus|course registration|ledger|payroll|procurement|purchasing card|onboarding|new employee|supervisor training|compliance training|campus connect|canvas (training|basics)|lab safety|research (compliance|administration)|grant writing for faculty|recruit(ing|ment) (event|session|table)|tabling|classroom speakers?|get to know|studio (maintenance|time|class)|pins? sale)\b|\([A-Z]{2,6}\d{2,4}\)/i;
const CAMPUS_TAG=/(^|\|)\s*(academic\/registrar|training and development|professional development|tabling|career development|faculty|staff|graduate school|advising|orientation)\s*(\||$)/i;
// An everyday-attraction invitation: "Stop by the Flamingo Pond this weekend to see the flamingos
// mid-meal" (Flamingo Gardens, Dec 12 2026, db-8658335) — a permanent pond, no time, no named
// event, no performance or program — read as a Sat+Sun dated event. The invitation wording
// alone isn't the signal (a real event's post says "come see" too); all four must hold: no
// start time, no named event in title or description, an invitation to come and look, and
// nothing scheduled (no show/tour/feeding/program, no time in the text). A seasonal character
// or food trucks keep a listing: Santa's arrival and a food-truck rally are happenings, not
// the everyday attraction. Sits after the "ongoing / year round" passive-display rule, so a
// permanent exhibit ("Dinosaur Hall", "Ongoing. See the T-Rex.") keeps that reason.
const ATTRACTION_INVITE=/\b(stop by|come (by|see|visit|check out|say hi)|drop by|swing by|visit (us|the|our)|come and see|see (the|our|some)|check out (the|our|some)|say hello to)\b/i;
const SCHEDULED_THING=/\b(show|performance|concert|tour|feeding|encounter|demonstration|program|workshop|class|talk|story ?time|ceremony|parade|festival|fair|market|movie|exhibit(ion)?|tickets?|registration|food trucks?|santa|easter bunny|character|meet and greet|\d{1,2}(:\d{2})?\s*(am|pm))\b/i;
export type DiscoveryReason="announcement"|"meeting"|"passive-display"|"service-or-support"|"fitness-class"|"recurring-instruction"|"marked-ineligible"|"everyday-attraction"|"missing-time"|"missing-place";
export function discoveryRejection(e:EventRecord):DiscoveryReason|null{
 if(e.isDiscoveryEligible===false)return"marked-ineligible";
 // A reader that states the time or the place was not stated: the event cannot publish on a
 // guess — no midnight "All day", no borrowed home city. After enrichment has tried, an event
 // with no known time or place is rejected (recorded in rejected_events, visible for review)
 // instead of published. The flags are set only at ingest, on the record itself; stored rows
 // never carry them, so this never hides a row at read time.
 if(e.timeUnknown)return"missing-time";
 if(e.placeUnknown)return"missing-place";
 const title=e.title.replace(/\bboard[- ]?games?\b/gi,"games");
 const tagText=(e.tags||[]).join(" | ");
 // Library calendars list real public programs (chair yoga, language cafés, citizenship
 // courses, mindfulness) next to their internal business. Those are classes people go to,
 // not city services — so a library source skips ONLY the class/service rules below
 // (SERVICE, CAMPUS, FITNESS, SKILL_COURSE, MULTI_SESSION, INSTRUCTION). Announcement,
 // meeting, passive-display, marked-ineligible and everyday-attraction rules still apply.
 // Same /librar/i name test the registry uses for libcal/communico/bibliocommons sources.
 const isLibrary=/librar/i.test(e.source||"");
 // A title that is only a status message (the organizer renamed a full program "Event Full. No longer accepting…").
 if(/^\W*(event (is )?full|(this )?(event|program|class) is full|no longer accepting|registration (is )?(closed|full)|sold out|waitlist (only|full)|full\b)\W*([.!]|$|no longer|\s*-)/i.test(title.trim()))return"announcement";
 if(ANNOUNCEMENT.test(title.trim())||CAPTION.test(title.trim()))return"announcement";
 if(DAY_AROUND_HOLIDAY.test(title.trim()))return"announcement";
 // Tide and weather advisories ("King Tides", "High Tide Alert") and a museum's monthly theme ("Children's Program
 // Theme: Holiday Magic" — "themes apply to museum programming"): notices, not events.
 if(/^\W*(king tides?|(seasonal )?high tides?( alert| advisory| warning)?|tidal flooding|coastal flood (advisory|warning)|heat advisory|freeze warning)\b/i.test(title.trim()))return"announcement";
 if(/\b(program|programming|monthly|weekly|month'?s|week'?s) theme\b/i.test(title))return"announcement";
 // The closure signal lives in the description (see CLOSURE_NOTICE): the title alone says nothing.
 // "Registration is closed" is stripped first: it is about a full class, not a closed venue.
 if(CLOSURE_NOTICE.test(`${title} ${String(e.desc||"").slice(0,400)}`.replace(REGISTRATION_CLOSED,"")))return"announcement";
 if(HOLIDAY_TITLE.test(title)&&BARE_CLOSED.test(String(e.desc||"").trim()))return"announcement";
 // A title that is only an audience word ("ALL AGES", "Everyone", "Kids") is a label, not an event.
 if(/^\W*(all ages|everyone|kids|children|adults|teens|families|family|free|seniors)\W*$/i.test(title.trim()))return"announcement";
 // Online-only programs aren't something to go to ("Online Event: Composting at Home 101", "Virtual: …", "Zoom …").
 if(/^\W*(online( event| program| class)?|virtual( event| program)?|zoom|webinar|livestream|live stream)\b\s*[:\-–|]?/i.test(title.trim())||/\b(online only|virtual only|via zoom|on zoom)\b/i.test(title))return"marked-ineligible";
 // A sentence cut off mid-way ("Join North Bergen for a spooktacular afternoon at") is post text, not a name.
 if(/\s(at|for|with|the|a|an|and|of|to|in|on|from|by|our|your)$/i.test(title.trim())&&title.trim().split(/\s+/).length>=4)return"announcement";
 // Post text read as a title: "POV You're a Yonkers firefighter", "We're just two weeks away…", "Snag books…",
 // "Providence has led the state in…".
 {const t=title.trim();
  if(/^(pov\b|we(’|')?re\b|we are\b|snag\b|grab\b|shop\b|check out\b|stop by\b|swipe\b|tag a\b|meet our\b|congrat|happy \w+day\b|throwback|tbt\b)/i.test(t)||/\b(has|have) (led|been|seen|made)\b|\bjust \w+ (days?|weeks?) away\b|\b(days?|weeks?) away\b|\bcoming soon\b/i.test(t))return"announcement";}
 // Public-works notices aren't events: "SE 6th Terrace Bridge Replacement - Bridge Construction Begins", lane closures,
 // detours, water-main work, road resurfacing. A groundbreaking or ribbon cutting people attend stays.
 if(/\b(construction (begins|starts|update|notice|alert|schedule)|(bridge|road|street|roadway|sidewalk|culvert|seawall) (replacement|repairs?|closures?|reconstruction|improvements?|work)|lane closures?|road closures?|street closures?|detours?|traffic (impacts?|alerts?|advisory|shifts?)|utility (work|installation|relocation)|water main|drainage (project|improvements?)|(re)?paving|milling and resurfacing|resurfacing project|boil water|service interruption|roadside maintenance|road maintenance|rezoning|land use amendment)\b/i.test(title)&&!/\b(groundbreaking|ribbon[- ]cutting|grand opening|open house|celebration|festival|run|walk|parade|tour)\b/i.test(title))return"announcement";
 // Promo captions read as titles: "Start your Sunday in Downtown Hollywood" (go get brunch somewhere).
 if(/^(start|spend|end) your (day|morning|evening|night|weekend|(mon|tues|wednes|thurs|fri|satur|sun)day)\b/i.test(title.trim()))return"announcement";
 // Reminders: "Fall Back Lauderdale Lakes", "Don’t forget to set your clocks back one hour".
 if(/\b(fall back|spring forward|clocks? (back|forward|ahead)|daylight sa(v|ving)s? time( ends| begins)?|time change)\b/i.test(title)&&!/\b(party|festival|run|5k|bash|celebration)\b/i.test(title))return"announcement";
 // Contest giveaways ("Giveaway! Tag a friend to win") are posts; community giveaways people go to (turkey, food,
 // backpack, toy, coat, school-supply giveaways) are events.
 if(/\bgive-?aways?\b/i.test(title)&&!/\b(turkey|thanksgiving|food|grocer(y|ies)|produce|meal|backpacks?|school suppl(y|ies)|toys?|coats?|bikes?|bicycles?|diapers?|books?|trees?|pumpkins?|holiday|christmas|community|drive[- ]?(thru|through|up)|distribution|pantry|ham|gift)\b/i.test(title))return"announcement";
 // Month / season greetings and round-ups: "Hello November", "Welcome Fall!", "November Events", "This Month at the
 // Library", "What's happening in November". A "November Fest" or "Hello Fall Festival" is a real event and stays.
 {const t=title.trim(),M="(january|february|march|april|may|june|july|august|september|october|november|december|fall|autumn|winter|spring|summer|the weekend|weekend|the holidays|holiday season|(the )?new (month|year)|(this|next) month)";
  if(new RegExp(`^\\W*(hello|hi|welcome( to)?|goodbye|bye(,? bye)?|happy|cheers to|so long)\\W*${M}\\W*$`,"i").test(t)
   ||new RegExp(`^\\W*(${M}|monthly|this month'?s?|(what'?s|what is) (happening|going on|on) (in|this|for) ${M}|(this|next) month (at|in) [\\w .'’-]+)\\s*(events?|calendar|line-?up|happenings|round-?up|highlights|at a glance|schedule|programs?|programming|activities|newsletter|recap)?\\W*$`,"i").test(t))return"announcement";}
 // School-district calendar business: grading dates, discipline hearings, closures, board ceremonies, vendor sessions.
 if(/\b(interim reports?|report cards?|progress reports?( issued)?|expulsions?|early (release|dismissal)|teacher (planning|workday|duty)|no school|schools? closed|student holiday|(first|last) day of school|end of (the )?(quarter|grading period|semester)|grading period|swearing[- ]in( ceremony)?|access opportunities|supplier diversity|vendor (workshop|outreach)|procurement|bid opening)\b/i.test(title)
  &&!/\b(camps?|fundraiser|festival|fair|cook-?off|class|party|celebration)\b/i.test(title))return"service-or-support";
 // Facility notices: "Reopening Notice – Veltri Tennis Center Update #3", "Pool Closure Notice", "Park Update".
 if(/\b(reopening|re-opening|closure|closing|closed) notice\b|\bupdate #?\s?\d+\b|\b(facility|park|pool|center|centre|field|court|library|playground|building) (closure|closures|update|reopening|reopens|is closed|will be closed)\b|^\W*(notice|update|alert)\W*$/i.test(title)&&!/\b(celebration|party|ribbon|grand (re)?opening|open house|festival)\b/i.test(title))return"announcement";
 // Getting there, not an event: "Circuit Park & Ride", shuttle service, parking info, free rides to the pier. A trolley
 // tour, a hayride or rides with Santa stay.
 if(/\b(park (and|&) ride|shuttle( service| bus| schedule)?|parking (info|information|map|update)|free (on-demand )?rides? (to|from)|on-demand rides?|circuit rides?|transportation (info|options|service)|road closures? (and|&) parking)\b/i.test(title)&&!/\b(tour|santa|holiday lights|hayride|festival|parade|trolley tour|party)\b/i.test(title))return"service-or-support";
 // A place list as a title — "All LCPL branches", "All locations" — is a closure or hours notice, not an event.
 if(/^\W*all ([\w.&'’-]+ ){0,3}(branches|locations|libraries|facilities|offices|centers|sites)\b/i.test(title))return"announcement";
 // A caption sentence as a title: "The surreal and immersive dance spectacle MOMIX BOTANICA will captivate you on N…".
 // Captions are written as sentences (mostly lowercase words); real titles are Title Case, even long ones ("I Didn't Ask
 // for This AI! How to Remove AI From Your Devices"). Only for posts, where captions become titles.
 {const w=title.split(/\s+/),STOP=/^(a|an|the|of|for|to|and|or|in|on|at|with|by|from|as|is|it|up|vs|w\/)$/;
  const lower=w.filter(x=>/^[a-z]/.test(x)&&!STOP.test(x)).length;
  if(/ · Instagram$|instagram/i.test(String((e as any).source||""))&&w.length>=10&&lower>=4&&/\b(will|you|your|we|our|us)\b/i.test(title))return"announcement";}
 // Countdown and sign-up teasers, not events: "TOMORROW", "The Countdown", "Two Days to Go", "3 days until
 // registration opens", "Pre-registration opens Sunday". A countdown party (New Year's Eve) stays.
 {const t=title.trim(),N="(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)";
  if(/^\W*(tomorrow|today|tonight|this (weekend|week|morning|afternoon|evening)|next week|(this )?(mon|tues|wednes|thurs|fri|satur|sun)day|coming soon|save the date|stay tuned|reminder|it'?s back|it['’]s back|we'?re back|we['’]re back|(she|he|it)'?s here|guess what|big news|announcement|exciting news|news)\W*$/i.test(t))return"announcement";
  if(!/\b(party|celebration|bash|gala|ball|new year|nye|concert|show|festival|countdown to (midnight|2\d{3}))\b/i.test(t)&&(/^\W*(the )?(final )?countdown( is on| begins| starts)?\W*$/i.test(t)||new RegExp(`\\b${N} (more )?(days?|weeks?|sleeps?) (to go|left|until|till|away)\\b|^\\W*only ${N} (days?|weeks?)\\b`,"i").test(t)))return"announcement";
  if(/\b(pre-?)?registration (opens|begins|starts|is (now )?open)\b|\bticket distribution (begins|starts|opens)\b|\btickets? (go|goes|are going) on sale\b|\bsign-?ups? (open|begin)\b/i.test(t))return"announcement";}
 // Ticket products and bookings listed as if they were events: daily admission, birthday-party packages, rentals.
 if(/^(general |museum |daily |timed[- ]entry |online )?(admission|tickets?)$|^birthday part(y|ies)( packages?| booking)?$|^(private|facility|room) (event|rental|booking)s?\b|^(closed|museum closed)\b/i.test(title.trim()))return"announcement";
 // A government word in an event's name isn't a meeting: "The Commission Cup 1-Mile Health Walk", "Council on Aging
 // Health Fair", "Board Game Night".
 if(MEETING.test(title)&&!/\b(walk(?!-in)|run|race|5k|10k|mile|cup|tournament|festival|fest|parade|concert|fair|celebration|party|gala|picnic|movie|fun day|fireworks|games?)\b/i.test(title))return"meeting";
 // Election notices ("West Regional Library serves as a general election site") aren't events.
 if(/\b(general|primary|special|municipal|presidential|midterm|run-?off) election\b|\bearly voting\b|\bpolling (place|site|location)\b|\belection day\b|\bvote here\b/i.test(`${title} ${String(e.desc||"").slice(0,200)}`)&&!/\b(watch party|forum|debate|candidate|registration drive)\b/i.test(title))return"announcement";
 // A "meeting" is administrative (negotiation, staff, general meeting) unless it's a club or group people join.
 if(/\bmeetings?\b/i.test(title)&&!/\b(club|group|circle|society|guild|support|social|meetup|families|parents|kids|teens|knitters|writers|readers|gardeners|chess|anime|lego)\b/i.test(title))return"meeting";
 if(/\bnegotiat\w*|\bcollective bargaining\b|\bunion (meeting|session)\b/i.test(title))return"meeting";
 // Regular religious services (from church and temple accounts): their festivals, trunk-or-treats and trivia nights stay.
 if(/\b(worship( service)?|sunday service|church service|holy (mass|communion|eucharist)|mass\b|sermon|bible (study|class)|prayer (service|meeting|group|night)|vespers|rosary|devotional|chapel( service)?|confirmation class|sunday school|youth group meeting|choir rehearsal)\b/i.test(title)&&!/\b(festival|fair|concert|carnival|trunk|trivia|fiesta|market|movie|picnic|block party)\b/i.test(title))return"announcement";
 // Not things to go to: bar drink specials, health services and information tables, constituent office hours.
 if(/\b(half[- ]price|happy hour|drink specials?|bogo|\$\d+ (drinks|margaritas|beers|wings|tacos))\b/i.test(title)&&!/\b(festival|crawl|party|tasting|music|trivia)\b/i.test(title))return"announcement";
 if(/\b(mammogra\w*|mobile (clinic|health|mammography)|flu shots?|vaccination clinic|blood pressure check|information table|info table|resource table|outreach table|rape treatment|constituent (tuesdays?|hours|meetings?|services)|hours of operation|adjusted hours|social worker|book[- ]a[- ]librarian)\b/i.test(title))return"announcement";
 if(e.isDiscoveryEligible===true)return null; // curated sources (Ticketmaster) skip the rest
 const strong=STRONG_TAG.test(tagText);
 const classTag=/(^|\|)\s*(class|workshop|technology)\s*(\||$)/i.test(tagText);
 if(PASSIVE.test(title)||(!strong&&/grab (?:and|&) go|information table/i.test(tagText)))return"passive-display";
 // Standing programs and admission offers, not things happening that day: "Museums for All" ($4 admission with SNAP),
 // "Museums on Us", "Blue Star Museums", "Culture Pass" — and anything whose own text says it runs "year round".
 if(/\b(museums? for all|museums? on us|bank of america.{0,3}s? museums|smithsonian museum day|free (museum|first) (day|sunday)s? (pass|program)|blue star museums?)\b/i.test(title)&&!/\b(festival|celebration|party|tour|workshop|concert)\b/i.test(title))return"passive-display";
 if(/^(museums? for all|museums? on us|blue star museums?|culture pass|library (museum )?pass(es)?|discount (tickets?|admission)|reduced admission|military discount|ebt (card )?(admission|discount)|snap (card )?(admission|discount))\b/i.test(title.trim()))return"passive-display";
 if(!strong&&!EVENT_TITLE.test(title)&&/^\W*(dates?:?\s*)?(year[- ]round|ongoing|every ?day|daily|permanent (exhibit|collection))\b/im.test(String(e.desc||"").slice(0,120)))return"passive-display";
 if(!isLibrary&&(SERVICE.test(title)||(!strong&&/career\/business/i.test(tagText))))return"service-or-support";
 // University calendars list their internal business next to public concerts and lectures: advising, staff
 // trainings with course codes, housing selection, defenses, student-only sessions. Those aren't for the public.
 if(!isLibrary&&(CAMPUS.test(title)||(!strong&&CAMPUS_TAG.test(tagText)&&!EVENT_TITLE.test(title))))return"service-or-support";
 // An everyday-attraction invitation is not an event (see ATTRACTION_INVITE above): a permanent
 // feature with no dated, ticketed or scheduled happening. A real event at the same attraction
 // stays: it names itself (Winter Wonderland, a festival, a tour, a feeding/show time) or states
 // a time. "Flamingo Pond viewing" (no time, "Stop by the Flamingo Pond this weekend…") drops;
 // "Hoffman's Chocolates Winter Wonderland" (nightly, 5:30 PM, ticketed) keeps.
 if((!e.time||e.time==="00:00:00")&&!EVENT_TITLE.test(title)&&!EVENT_TITLE.test(String(e.desc||""))&&ATTRACTION_INVITE.test(String(e.desc||""))&&!SCHEDULED_THING.test(`${title} ${String(e.desc||"")}`))return"everyday-attraction";
 if(EVENT_TITLE.test(title))return null;
 if(!isLibrary&&FITNESS.test(title))return"fitness-class";
 if(!isLibrary&&SKILL_COURSE.test(title)&&(classTag||/\b(class|course|caf[eé]|workshop|essentials|basics|literacy|training|level)\b/i.test(title)))return"recurring-instruction";
 if(!isLibrary&&(MULTI_SESSION.test(title)||INSTRUCTION.test(title)))return"recurring-instruction";
 return null;
}
// ---------- Cancellation notices ----------
// A listing that says the event is NOT happening ("No Mid-Week Services TONIGHT",
// "There will be no mid-week services held this evening" — Plantation Baptist Church,
// Wed Dec 23 2026, db-10260077) is a notice, not an event: it must never be published
// as one. Individual readers already flag cancellations they recognize (Instagram's
// cancelled flag, JSON-LD eventStatus), but a reader can miss one — the webpage reader
// did here — and the notice then lands on the feed as a real event. This is the
// class-wide backstop, checked in runSource so every platform passes through it.
// Skipped records land in rejected_events with reason "cancelled", visible for review
// like every other rejection. The already-stored row goes stale on the next ingest:
// it is not re-verified, so the run's stale-marking removes it from the feed.
//
// Precision matters more than recall here: a false positive hides a real event, so
// every pattern asserts non-occurrence, and the bare word "no" is never enough.
// Deliberately NOT caught:
//   "No registration required" / "No cost" / "No pets allowed" — "no" + a word that
//   isn't a gathering noun (registration, cost, pets, ...).
//   "Noel", "Noche de...", "Know Your Rights", "Noon ..." — "no" inside another word.
//   "This event was postponed from last week to this Friday" — a reschedule, not a
//   cancellation: the event IS happening, on the new date.
//   "We will not meet at the usual place" — a moved meeting, not a cancelled one
//   (only "will not meet tonight/today/this evening" counts).
//   "The concert will not be held at the park; it moves indoors" — a relocation,
//   not a cancellation (only "will not be held tonight/due to/…" or a bare
//   "will not be held." counts).
//   "Canceling Cable TV 101" — the gerund is a topic, not a cancellation.
// Known trade-off: a title that merely contains "cancelled"/"postponed" anywhere
// ("Winter Gala — Postponed to Jan 5") is treated as a notice about the listed date;
// the rescheduled date must arrive as its own listing, which is how sources list it.
const CANCEL_NOUN="(?:service|services|class|classes|meeting|meetings|worship|mass|school|practice|rehearsal|program|programme|programs|event|events|gathering|session|sessions|activit(?:y|ies))";
const CANCEL_WORD=/\b(cancel+ed|canceled|postponed)\b/i;
const NO_GATHERING_TITLE=new RegExp(`^\\W*no\\s+(?:mid-?week\\s+)?${CANCEL_NOUN}\\b`,"i");
const NO_GATHERING_DESC=new RegExp(`\\bno\\s+(?:mid-?week\\s+)?${CANCEL_NOUN}\\b[^.!?]{0,50}\\b(held|tonight|today|this evening|this week)\\b`,"i");
const CANCEL_AUX=/\b(has been|have been|is|was|will be)\s+(cancel+ed|canceled|postponed)\b/i;
const CANCEL_LEAD=/^\W*(cancel+ed|canceled|postponed)\b/i;
// "Postponed to this Friday" / "postponed from last week to next Saturday": the event
// was moved, not called off — it IS happening, on the new date. Exempts the description
// rule only; a title that says postponed is still a notice about the listed date.
// "Postponed to a later date" names no date, so it does NOT exempt: the event is not
// happening on the listed date.
const RESCHEDULED=/\bpostponed\b[^.!?]{0,80}\bto\s+(?:the\s+|a\s+|this\s+|next\s+)?(?:\d|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)\b/i;
const NOT_HELD_TAIL="(?:tonight|today|this evening|this week|this month|this year|due to|because|until|anymore|indefinitely)";
const NOT_HELD=new RegExp(`\\b(will not|won'?t|will no longer)\\s+be\\s+(held|taking place|happen(?:ing)?)\\b(?:[^.!?]{0,40}\\b${NOT_HELD_TAIL}\\b|\\s*[.!?]|\\s*$)`,"i");
const NOT_BEING_HELD=new RegExp(`\\b(is|are|was|were)\\s+not\\s+being\\s+held\\b(?:[^.!?]{0,40}\\b${NOT_HELD_TAIL}\\b|\\s*[.!?]|\\s*$)`,"i");
const NOT_MEETING=/\b(will not|won'?t)\s+meet\b[^.!?]{0,30}\b(tonight|today|this evening|this week)\b/i;
const CALLED_OFF=/\bcalled off\b/i;
const RAIN_OUT=/^\W*rain ?out\b/i;

/** Whether this title/description says the event is NOT happening — a cancellation
 *  notice, not an event. */
export function isCancellationNotice(title:string,description?:string|null):boolean{
 const t=String(title||""),d=String(description||"");
 if(CANCEL_WORD.test(t)||NO_GATHERING_TITLE.test(t)||CALLED_OFF.test(t)||RAIN_OUT.test(t))return true;
 if(!d)return false;
 if(CALLED_OFF.test(d))return true;
 if(NO_GATHERING_DESC.test(d))return true;
 if(NOT_HELD.test(d)||NOT_BEING_HELD.test(d)||NOT_MEETING.test(d))return true;
 // "has been cancelled" / "is postponed" / a description that opens with "Cancelled: …" —
 // but not a reschedule ("postponed … to …"), which still happens on the new date.
 if((CANCEL_AUX.test(d)||CANCEL_LEAD.test(d))&&!RESCHEDULED.test(d))return true;
 return false;
}
export function isDiscoveryEvent(e:EventRecord){return discoveryRejection(e)===null}
export function classifyEventType(e:EventRecord):EventRecord["eventType"]{
 const r=discoveryRejection(e);
 return r==="meeting"?"meeting":r==="fitness-class"||r==="recurring-instruction"?"class":r==="service-or-support"?"program":r==="passive-display"||r==="everyday-attraction"?"attraction":"event";
}

// ---------- Normalization ----------
/** Descriptions copied verbatim from a source can carry a date range from another year:
 *  "Friday, November 25, 2022 - Sunday, November 27, 2022 @ 11:00 am - 5:30 pm - Find a
 *  fur-ever friend" on an event dated 2026-11-27 (Black Furrday, Nov 27, 2026). A date whose
 *  year is not the event's year is stale copy, not information: strip the date (and its time
 *  and trailing dash) and keep the rest. A date in the event's own year stays. A date range
 *  in the same year on a different day is left alone — a description may legitimately mention
 *  another day ("rescheduled from November 20"), so only the year is judged here. */
const DATE_MONTH="(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DATE_WEEKDAY="(?:mon|tues|wednes|thurs|fri|satur|sun)day";
const STALE_DATE=new RegExp(
 `(?:(?:${DATE_WEEKDAY}),?\\s+)?${DATE_MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:\\s*(?:-|–|—|to)\\s*(?:(?:${DATE_WEEKDAY}),?\\s+)?(?:${DATE_MONTH}\\.?\\s+)?\\d{1,2}(?:st|nd|rd|th)?)?,?\\s*\\d{4}`+
 `(?:\\s*@\\s*\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)?(?:\\s*(?:-|–|—|to)\\s*\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)?)?)?`+
 `(?:\\s*[-–—:|]\\s*)?`+
 `|\\b\\d{1,2}\\/\\d{1,2}\\/\\d{4}\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b`,"gi");
export function cleanStaleDates(desc:string,date:string):string{
 const y=/^(\d{4})-/.exec(String(date||""))?.[1];if(!y)return desc;
 const out=String(desc||"").replace(STALE_DATE,m=>{
  const years=m.match(/\b\d{4}\b/g)||[];
  return years.some(yy=>yy!==y)?"":m;
 });
 // Removing a leading date can leave its separator ("- Find a fur-ever friend") and double spaces.
 return out.replace(/\s{2,}/g," ").replace(/^\s*[-–—:|]+\s*/,"").replace(/\s*[-–—:|]+\s*$/,"").trim();
}

/** A clean event name: no emoji, and no audience/price note tacked on after a period
 *  ("Halloween Storytime at City Hall. Kids 5 & under 🎃👻" → "Halloween Storytime at City Hall"). */
export function cleanTitle(t:string):string{
 let x=String(t||"").replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D\u20E3]/gu,"").replace(/\s{2,}/g," ").trim();
 const m=x.match(/^(.{6,}?)[.!|•·–—-]\s+((?:for\s+)?(?:kids?|children|ages?|all ages|families|family|adults?|teens?|tweens?|grades?|free|no cost|seniors?|toddlers?|babies|everyone|open to)\b.*|\d{1,2}\s*(?:&|and)\s*(?:under|up|older)\b.*|\d{1,2}\s*\+.*)$/i);
 if(m)x=m[1].trim();
 x=x.replace(/(\p{L}{2})-\s+(?=\p{Lu}\p{Ll})/gu,"$1 – ");
 // "PUBLIC NOTICE - Veterans Day Celebration at Veterans Park" (a town's notice that officials may attend): the event's name.
 x=x.replace(/^\W*public notice\s*[-–—:|]?\s*/i,"");
 // "Library Outreach Event: Tides and Tidings: Holiday by the Bay" (the library is visiting someone else's event): the event's name.
 x=x.replace(/^(?:library\s+)?outreach(?:\s+event)?\s*[:|–—-]\s*/i,"");
 // Room codes in front: "(SM) Rotary Club Pancake Breakfast", "(LG) …" (small / large room) — the same event.
 x=x.replace(/^\((?:[A-Z]{1,4}\d?|rm\.? ?\d+)\)\s+/i,"");
 // Ages in the name: "Scavenger Hunt, Ages 3-12 yo", "Lego Club (Ages 6–10)", "Storytime - Ages 0-5", "Art (Grades K-5)":
 // the card shows the ages as their own chip, so they come out of the title (and still set the ages).
 {const y=x.replace(/\s*(?:[,:;|–—-]\s*|\(\s*|\[\s*)(?:for\s+)?(?:ages?|aged|grades?|gr\.?)\s*(?:k|pre-?k|\d{1,2})(?:\s*(?:-|–|to|through|&|and)\s*(?:\d{1,2}|up|under|older|adults?))?\s*(?:\+|yrs?|years?(?: old)?|yo|y\.o\.?|months?)?\s*[)\]]?/gi," ").replace(/\s*\(\s*(?:\d{1,2}\s*(?:-|–)\s*\d{1,2}|\d{1,2}\+)\s*(?:yrs?|years?|yo|months?)?\s*\)/gi," ").replace(/\s{2,}/g," ").trim();
  if(y.length>=3&&y!==x)x=y}
 // A "when" word in front of the name: "TOMORROW Honoring Those Who Serve", "TONIGHT: Movie in the Park", "This Saturday - Fall Fest".
 {const y=x.replace(/^(?:(?:today|tomorrow|tonight|this (?:week(?:end)?|morning|afternoon|evening|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|next (?:week|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|now|reminder|last chance|happening (?:today|now|tomorrow)|coming (?:up|soon)|new|update)\b[\s:!.,–—-]*)+/i,"");if(y!==x&&y.split(/\s+/).length>=2)x=y.replace(/^./,c=>c.toUpperCase())}
 // Invitation wording in front of the name: "Get ready for Rahway's Pup-kin Parade" → "Rahway's Pup-kin Parade".
 {const y=x.replace(/^(?:get ready for|join us (?:for|at)|free (?:at|to|for)|come (?:out )?(?:to|for)|don'?t miss|save the date(?: for)?|mark your calendars?(?: for)?|you(?:'re| are) invited to)\s+(?:the\s+|our\s+)?/i,"");if(y!==x&&y.split(/\s+/).length>=2)x=y.replace(/^./,c=>c.toUpperCase())}
 // "… BEGINNING SEPT. 14" / "… starting Oct 3" / "… every Monday": when, not name.
 x=x.replace(/\s+(?:[-–—|]\s*)?(?:beginning|starting|starts|begins|returns|resumes|every|each|this|on)\s+(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*\d{1,2}(?:st|nd|rd|th)?|\d{1,2}\/\d{1,2})\b.*$/i,"").trim()||x;
 // ALL-CAPS titles read as shouting: "MONDAY NIGHT FOOTBALL AT BAR TULIO'S" → "Monday Night Football at Bar Tulio's".
 const letters=x.replace(/[^A-Za-z]/g,"");
 if(letters.length>=10&&letters.replace(/[^A-Z]/g,"").length/letters.length>0.85){
  const KEEP=/^(NFL|NBA|MLB|NHL|MLS|WNBA|NCAA|DJ|DJS|USA|US|UF|FIU|FAU|UCF|USF|FSU|UNC|NYC|LGBTQ\+?|YMCA|YMCA'S|BBQ|II|III|IV|5K|10K|TV|AI|STEM|STEAM|ESL|GED|SAT|ACT|ADA|CPR|NJ|NY|FL|PA|CT|MA|MD|VA|NC|SC|GA|DC|DE|RI|NH|VT|ME)$/;
  const SMALL=/^(a|an|and|at|by|for|in|of|on|or|the|to|with|vs\.?|from)$/i;
  x=x.split(/(\s+)/).map((w,i)=>{if(/^\s+$/.test(w))return w;const core=w.replace(/[^A-Za-z0-9+']/g,"");if(KEEP.test(core))return w;const lw=w.toLowerCase();
   return i>0&&SMALL.test(core)?lw:lw.replace(/[a-z]/,c=>c.toUpperCase())}).join("");
 }
 x=x.replace(/^[a-z]/,c=>c.toUpperCase());
 return x.replace(/[\s.,;:!|•·–—-]+$/,"").trim()||String(t||"").trim();
}
export function normalize(e:EventRecord):EventRecord{
 const rawTitle=e.title;
 // A price stated in the write-up ("Tickets $24 adults…") is the listing's price even when
 // the source left priceText empty (Winter Wonderland's caption stated it; the reader never
 // parsed it). The reader now parses captions too; this is the backstop for web sources.
 if(!e.priceText){const p=priceFromText(e.desc||"");if(p)e={...e,priceText:p}}
 // Venue wording from posts: "Begins at Tamarac City Hall" → "Tamarac City Hall".
 if(e.venue)e={...e,venue:e.venue.replace(/^(?:begins|starts|starting|meet(?:s|ing)?|located|held|hosted|takes place|happening|join us)\s+(?:at|in|on)\s+/i,"").trim()||e.venue};
 // A description cut off mid-word by a source's length limit ("📅 Tuesday, Oc"): drop the unfinished last line.
 if(e.desc&&e.desc.length>=250){const ls=e.desc.split("\n");const last=ls[ls.length-1].trim();if(ls.length>1&&last.length<40&&!/[.!?)"”]$/.test(last))e={...e,desc:ls.slice(0,-1).join("\n").trim()}}
 // A description copied verbatim from a source can carry another year's dates (Black Furrday's
 // 2022 range on a 2026 event): strip them at ingestion, like the cards do at serve time.
 if(e.desc&&e.date)e={...e,desc:cleanStaleDates(e.desc,e.date)};
 if(e.title){const c=cleanTitle(e.title);if(c!==e.title){const note=e.title.startsWith(c)?e.title.slice(c.length).replace(/^[\s.!|•·–—,:;(-]+/,"").replace(/[)\]]$/,"").trim():"";e={...e,title:c,desc:note&&!/^[\p{Extended_Pictographic}\s]*$/u.test(note)&&!textAgeRange(note)&&!(e.desc||"").includes(note)?`${note}${e.desc?"\n"+e.desc:""}`:e.desc}}}
 const paid=/\$\s*[1-9]/.test(e.priceText||"")||e.source==="Ticketmaster";
 let free=e.isFree===true||(!paid&&/\bfree\b/i.test([e.priceText,e.desc,...(e.tags||[])].filter(Boolean).join(" ")));
 const ages=e.ageMin!=null&&e.ageMax!=null?[e.ageMin,e.ageMax] as [number,number]:(textAgeRange(rawTitle||"")||ageRange(e));
 let tags=[...(e.tags||[])].filter(t=>!junkTag(t));
 if(ages){
  // Kids = the audience is children/teens. Family = kids can come (all-ages).
  const kids=ages[1]<=18;
  tags=tags.filter(t=>t!=="Kids");
  if(kids)tags.push("Kids");
  // Family = made with families in mind: a kids' audience or a listing that says "family/families". "Everyone" or
  // "All ages" only means anyone may come (a Yiddish song recital is open to everyone, not a family outing).
  if(kids||(e.tags||[]).some(t=>/\bfamil(y|ies)\b/i.test(t)))tags.push("Family");
 }
 if(free)tags.push("Free");
 // Setting (Indoor/Outdoor): see settingFor in lib/facets.ts (also re-applied when results are served).
 const st=settingFor({title:e.title,venue:e.venue,source:e.source,desc:e.desc});if(st)tags.push(st);
 // In Spanish (not Spanish-learning classes, which the discovery rules drop).
 if(/\b(en espa[ñn]ol|espa[ñn]ol|in spanish|bilingual|biling[üu]e)\b/i.test(`${e.title} ${(e.tags||[]).join(" ")}`))tags.push("En Español");
 // Seniors: audience starts at 50+ or is labeled for older adults.
 if((ages&&ages[0]>=50)||/\b(seniors?|older adults|55\+|50\+|60\+|active adults?)\b/i.test(`${e.title} ${(e.tags||[]).join(" ")}`))tags.push("Seniors");
 // A venue that charges admission (lib/venueAdmission.ts): the listing shows Paid + the
 // admission price even when the source never mentions cost (Flamingo Gardens, Dec 12 2026).
 // A stated price wins; an explicit "free admission" wins (a free-admission day); a listing
 // that says it is a separately ticketed event keeps its own (unknown) price instead of the
 // day-admission one (Zoo Lights is not Zoo Miami day admission). A bare "free" elsewhere
 // ("free parking", "kids under 2 free") does not — adults still pay.
 const adm=admissionForVenue(e.venue);
 const separateTicket=SEPARATE_TICKET.test(`${e.title} ${e.desc||""}`);
 // A stored price of exactly "Free" is an explicit statement, not a missing price — same
 // guard as venueAdmissionPrice (lib/venueAdmission.ts). "Free with Museum admission" is
 // different: the program is free but admission is still paid, so only a bare "Free" blocks.
 if(adm&&!paid&&!separateTicket&&!/^\s*free\s*[.!]?$/i.test(e.priceText||"")&&!EXPLICIT_FREE.test(`${e.title} ${e.desc||""} ${e.priceText||""}`)){
  if(adm.priceText)e={...e,priceText:adm.priceText};
  free=false;tags=tags.filter(t=>!/^free$/i.test(t.trim()));tags.push("Paid");
 }
 // A price stated by the source itself (not the venue admission) is also paid: the listing
 // shows the Paid tag even though no venue rule fired (the Winter Wonderland caption stated
 // $24/$17 and the row still carried no Paid marker from the price alone).
 if(paid&&!free){tags=tags.filter(t=>!/^free$/i.test(t.trim()));if(!tags.some(t=>/^paid$/i.test(t.trim())))tags.push("Paid")}
 return{...e,title:e.title.trim(),venue:e.venue.trim(),city:e.city.trim(),tags:Array.from(new Set(tags)),isFree:free,
  // An assumed-Free mark only ever rides on a Free listing: a venue admission price or a stated
  // price found later in this same pass flips the listing to Paid, and the assumption goes with it.
  freeAssumed:free?!!e.freeAssumed:false,
  ageMin:ages?.[0],ageMax:ages?.[1],lastVerified:e.lastVerified||new Date().toISOString()};
}

/** The cost an event page states in a labeled field ("Cost: $5 (pre-purchase) $8 (day of event)", "Admission: Free",
 *  a sidebar "Event Snapshot → Cost"). City sites often keep the price there and not in the description, so a missing
 *  price in the text must not be read as "free". Returns the stated cost text, or undefined if the page has none. */
/** The event's own photo from its page (og:image / twitter:image), as a full link. Site logos, icons and stock
 *  "share" images are skipped; a picture many different events share is hidden later anyway (shared-photo rule). */
export function pictureFromPage(html:string,pageUrl:string):string|undefined{
 const m=html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*content=["']([^"']+)["']/i)||html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i);
 const raw=m?.[1]?.replace(/&amp;/g,"&").trim();if(!raw)return;
 let u:string;try{u=new URL(raw,pageUrl).toString()}catch{return}
 if(!/^https?:/.test(u)||/icon|banner[-_]?default/i.test(u)||isGenericPicture(u))return;
 return u;
}
export function costFromPage(html:string):string|undefined{
 const text=html.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi," ")
  .replace(/<\/(h\d|dt|th|strong|b|label|span|div|p|li|td|dd)>/gi,"$&\n").replace(/<br\s*\/?>/gi,"\n");
 const lines=stripLines(text);
 for(let i=0;i<lines.length;i++){
  const l=lines[i],m=l.match(/^(cost|costs|admission|general admission|price|prices|fees?|tickets?|entry|registration fee|ticket prices?|reserved seat(?:ing|s)?|seats?|seating)\s*:?\s*(.*)$/i);
  if(!m)continue;
  // "Cost" on its own line (a heading) → the value is on the next line(s).
  let v=m[2].trim();if(!v)v=(lines[i+1]||"")+(/\$|free/i.test(lines[i+2]||"")?" "+lines[i+2]:"");
  v=v.replace(/\s+/g," ").trim().slice(0,140);
  if(v&&(/\$\s?\d|\bfree\b|no (cost|charge)|\d+\s*dollars/i.test(v)))return v;
 }
 // No labelled line: a line that pairs a price with tickets/seats ("Reserved Seats $20", "Tickets are $15 in advance").
 for(const l of lines){if(l.length<=160&&/\$\s?\d/.test(l)&&/\b(tickets?|seats?|seating|admission|per (person|vehicle|car)|entry|cost)\b/i.test(l))return l.replace(/\s+/g," ").trim()}
 return undefined;
}
function stripLines(s:string){return s.split("\n").map(x=>x.replace(/<[^>]+>/g," ").replace(/&nbsp;|&#160;/g," ").replace(/&amp;/g,"&").replace(/\s+/g," ").trim()).filter(Boolean)}

/** A price stated in prose ("$24 adults (12+) | $17 children (3-11) | Free for ages 2 and under",
 *  "Tickets $24 adults, $17 children", "$10 per person", "$10 per vehicle", "$10/vehicle"): the priced segments joined, up to 140
 *  characters — the length the event page shows. Only segments that name who pays (adults,
 *  children, admission, tickets, per person, per vehicle): "$5 parking", "$10 donation" and "$2 raffle"
 *  are not the event's price. A "free for ages …" segment and a "Members save 25%" note ride
 *  along when priced segments exist. Nothing priced: undefined. The Instagram reader missed
 *  this entirely (Winter Wonderland, Dec 12 2026: the caption stated "$24 adults (12+) |
 *  $17 children (3-11) | Free for ages 2 and under" and the listing still showed Paid with
 *  no amount). */
export function priceFromText(text:string):string|undefined{
 const segs=String(text||"").split(/[|\n;•·]+|\.\s+/).map(s=>s.replace(/\s+/g," ").trim().replace(/\.+$/,"").trim()).filter(Boolean);
 const WHO=/\b(adults?|children|kids?|seniors?|general|admission|tickets?|per (person|vehicle|car)|each|members?|family|ages?|vehicles?|cars?)\b/i;
 const NOT=/\b(parking|donation|raffle|food|drinks?|vendors?|merch(andise)?|gift shop)\b/i;
 const priced=segs.filter(s=>/\$\s?\d/.test(s)&&WHO.test(s)&&!NOT.test(s));
 if(!priced.length)return undefined;
 const freeAge=segs.filter(s=>/\bfree\b/i.test(s)&&/\b(ages?|under|children|kids?)\b/i.test(s)&&!NOT.test(s)&&!priced.includes(s));
 const memberNote=segs.filter(s=>/\bmembers?\s+(save|get)\s+\d+\s*%/i.test(s)&&!priced.includes(s));
 const out=[...priced,...freeAge,...memberNote].join(", ");
 return out.slice(0,140).trim()||undefined;
}
