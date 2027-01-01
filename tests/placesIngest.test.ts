import {test} from "node:test";
import assert from "node:assert/strict";
import {placeSlug,sourcePlaceName,candidateKey,townCoords,isPilotTown,passesInclusionTest,guessCategory,isPlaceCategory,hoursClauseFromText,adultPriceFromText,buildSummaryLine,pageText,extractOgImage,extractMetaDescription,descriptionFromPage,extractHoursLink,placeNameTokens,tokensMatch,placeNameKey,closeNameMatch,photoAspectOk,nextJan1,seasonWindow,seasonState,seasonEvidenceOk,publishGate,reverifyDecision,reverifyPlan,isUnreachableFlag,summaryWriteClearsFlag,verifyRank,verifyAttemptCounts,photoRetryDue,reverifyQueue,CANDIDATE_UPSERT_SQL,commonsLocationOk,commonsFileIsPhoto,COMMONS_NEAR_MI,REJECTED_RETENTION_DAYS,DAILY_ATTRACTION_REASON,PILOT_AREA} from "../lib/placesIngest";

// Automated places ingestion pipeline (Dec 27, 2026). The DB-backed steps
// (mine / verify / reverify) run against the real database on preview, so
// these tests pin the DECISIONS those steps make, exercised against
// representative data: mined candidate rows, page texts the verifier reads,
// stored summaries the re-check compares, and seasonal windows. A bad guess
// must never publish under a wrong name, category, price or photo.

test("constants: the rejected-listings window the mine step reads",()=>{
 assert.equal(REJECTED_RETENTION_DAYS,2);
 assert.equal(DAILY_ATTRACTION_REASON,"not-discovery:daily-attraction");
 assert.equal(PILOT_AREA,"south-florida");
});

test("placeSlug: lowercase, dashes, no leading 'the', capped",()=>{
 assert.equal(placeSlug("Zoo Miami"),"zoo-miami");
 assert.equal(placeSlug("The Butterfly World"),"butterfly-world");
 assert.equal(placeSlug("Flamingo Gardens!"),"flamingo-gardens");
 assert.equal(placeSlug(""),"");
});

test("sourcePlaceName: the part before the platform suffix is the place",()=>{
 assert.equal(sourcePlaceName("Zoo Miami · Instagram"),"Zoo Miami");
 assert.equal(sourcePlaceName("Tinez Farms"),"Tinez Farms");
});

test("candidateKey: the same source and title dedupe across cases",()=>{
 assert.equal(candidateKey("Zoo Miami · Instagram","Daily"),candidateKey("zoo miami · instagram","daily"));
 assert.notEqual(candidateKey("Zoo Miami","Daily"),candidateKey("Flamingo Gardens","Daily"));
});

test("townCoords and isPilotTown: the tri-county pilot, not the state",()=>{
 assert.deepEqual(townCoords("Sunrise, FL"),{latitude:26.16697,longitude:-80.25659});
 assert.deepEqual(townCoords("Sunrise"),{latitude:26.16697,longitude:-80.25659});
 assert.equal(townCoords("Nowhere, ZZ"),null);
 assert.equal(isPilotTown("Sunrise, FL"),true);
 assert.equal(isPilotTown("Fort Lauderdale, FL"),true);
 assert.equal(isPilotTown("Miami, FL"),true);
 assert.equal(isPilotTown("Orlando, FL"),false);
 assert.equal(isPilotTown("Nowhere, ZZ"),false);
 assert.equal(isPilotTown(null),false);
});

test("passesInclusionTest: a place you go to, not a library, a school or a class",()=>{
 assert.deepEqual(passesInclusionTest("Zoo Miami",""),{ok:true});
 assert.deepEqual(passesInclusionTest("Flamingo Gardens",""),{ok:true});
 assert.equal(passesInclusionTest("Weston Library","").ok,false);
 assert.equal(passesInclusionTest("City of Sunrise","").ok,false);
 assert.equal(passesInclusionTest("Sunrise High School","").ok,false);
 assert.equal(passesInclusionTest("Zoo Miami","Storytime for kids").ok,false);
 assert.equal(passesInclusionTest("","").ok,false);
});

test("guessCategory: the 8 merged pairs, or null when there is no guess",()=>{
 assert.equal(guessCategory("Zoo Miami",""),"zoo");
 assert.equal(guessCategory("Flamingo Gardens",""),"garden");
 assert.equal(guessCategory("Tinez Farms",""),"farm");
 assert.equal(guessCategory("Graziani Family Christmas Lights",""),"display");
 assert.equal(guessCategory("Museum of Discovery and Science",""),"museum");
 assert.equal(guessCategory("Butterfly World",""),"garden");
 assert.equal(guessCategory("Miami Beach",""),"beach");
 assert.equal(guessCategory("Everglades National Park",""),"park");
 assert.equal(guessCategory("Some Random Place",""),null);
 assert.equal(isPlaceCategory("farm"),true);
 assert.equal(isPlaceCategory("library"),false);
 assert.equal(isPlaceCategory(null),false);
});

test("hoursClauseFromText: a line the hours parser understands, never a price line",()=>{
 assert.equal(hoursClauseFromText("Monday - Friday 9:00 AM - 5:00 PM"),"Monday - Friday 9:00 AM - 5:00 PM");
 assert.equal(hoursClauseFromText("Tickets from $25\nMonday - Friday 9am - 5pm"),"Monday - Friday 9am - 5pm");
 assert.equal(hoursClauseFromText("Monday - Friday\n9:00 AM - 5:00 PM"),"Monday - Friday 9:00 AM - 5:00 PM");
 assert.equal(hoursClauseFromText("Welcome to our website\nWe are a lovely place"),null);
 assert.equal(hoursClauseFromText("Saturday 10am-4pm; Sunday 12pm-4pm"),"Saturday 10am-4pm; Sunday 12pm-4pm");
});

test("adultPriceFromText: the adult 'from $X', never a membership price",()=>{
 assert.equal(adultPriceFromText("General admission from $24.95"),"$24.95");
 assert.equal(adultPriceFromText("Admission $24 adult"),"$24");
 assert.equal(adultPriceFromText("Adults $30, children $26"),"$30");
 assert.equal(adultPriceFromText("Tickets from $15"),"$15");
 assert.equal(adultPriceFromText("Membership from $50/year"),null);
 assert.equal(adultPriceFromText("Free admission"),null);
});

test("buildSummaryLine: hours plus the verified price, never invented",()=>{
 assert.equal(buildSummaryLine("Monday - Friday 9am - 5pm","$24.95"),"Monday - Friday 9am - 5pm · from $24.95");
 assert.equal(buildSummaryLine("Monday - Friday 9am - 5pm",null),"Monday - Friday 9am - 5pm");
 assert.equal(buildSummaryLine(null,"$24.95"),"Hours not published · from $24.95");
 assert.equal(buildSummaryLine(null,null),"Hours not published");
});

test("pageText: the words a visitor sees, no scripts or styles",()=>{
 const t=pageText("<html><head><style>.a{color:red}</style></head><body><h1>Zoo Miami</h1><p>Open daily &amp; fun</p><script>var x=1;</script></body></html>");
 assert.ok(t.includes("Zoo Miami"));
 assert.ok(t.includes("Open daily & fun"));
 assert.ok(!t.includes("var x"));
 assert.ok(!t.includes("color:red"));
});

test("extractOgImage: the page's share picture, not its logo",()=>{
 assert.equal(extractOgImage(`<meta property="og:image" content="https://example.com/photo.jpg">`,"https://example.com/"),"https://example.com/photo.jpg");
 assert.equal(extractOgImage(`<meta property="og:image" content="https://example.com/logo.png">`,"https://example.com/"),null);
 assert.equal(extractOgImage(`<meta property="og:image" content="/images/photo.jpg">`,"https://example.com/visit"),"https://example.com/images/photo.jpg");
 assert.equal(extractOgImage("<p>no image</p>","https://example.com/"),null);
});

test("extractMetaDescription: the page's own summary",()=>{
 assert.equal(extractMetaDescription(`<meta name="description" content="A lovely garden.">`),"A lovely garden.");
 assert.equal(extractMetaDescription("<p>no description</p>"),null);
});

test("placeNameTokens and tokensMatch: the title must name the place",()=>{
 assert.deepEqual(placeNameTokens("Flamingo Gardens"),["flamingo","gardens"]);
 assert.equal(tokensMatch(placeNameTokens("Flamingo Gardens"),"Flamingo Gardens is lovely"),true);
 assert.equal(tokensMatch(placeNameTokens("Flamingo Gardens"),"A zoo in Miami"),false);
 assert.equal(tokensMatch(placeNameTokens("Zoo"),"Zoo Miami"),true);
});

test("nextJan1: the next January 1",()=>{
 assert.equal(nextJan1(new Date("2026-12-27")),"2027-01-01");
 assert.equal(nextJan1(new Date("2026-01-15")),"2027-01-01");
});

test("adultPriceFromText: only an admission price counts, never the homepage's other offers",()=>{
 // The first "from $X" on a homepage is usually a party, a gift card or a
 // rental — none of those is admission.
 assert.equal(adultPriceFromText("Parties from $299"),null);
 assert.equal(adultPriceFromText("Gift cards from $25"),null);
 assert.equal(adultPriceFromText("Rentals from $500"),null);
 assert.equal(adultPriceFromText("Memberships from $50/year"),null);
 // Admission words tied to the number, on either side.
 assert.equal(adultPriceFromText("Admission is $20"),"$20");
 assert.equal(adultPriceFromText("Admission: $20"),"$20");
 assert.equal(adultPriceFromText("$24 general admission"),"$24");
 // A thousands separator is part of the price; a list comma is not.
 assert.equal(adultPriceFromText("Tickets $1,250 per group"),"$1,250");
 assert.equal(adultPriceFromText("Adults $30, children $26"),"$30");
});

test("guessCategory: indoor play and neighbourhood names no longer guess wrong",()=>{
 assert.equal(guessCategory("Urban Air Trampoline Park",""),null);
 assert.equal(guessCategory("Lucky Strike Bowling",""),null);
 assert.equal(guessCategory("Dave and Busters Arcade",""),null);
 assert.equal(guessCategory("Coconut Grove",""),null);
 assert.equal(guessCategory("Rapids Water Park",""),"water");
 assert.equal(guessCategory("Coconut Creek Butterfly Park",""),"garden");
});

test("mining rules against candidate data: what a mined row becomes",()=>{
 // A mined row is (place name, listing title): the inclusion test and the
 // category guess decide its fate before any fetch happens.
 const rows:{name:string;title:string;ok:boolean;category:string|null}[]=[
  {name:"Zoo Miami",title:"Daily admission",ok:true,category:"zoo"},
  {name:"West Regional Library",title:"Daily hours",ok:false,category:null},
  {name:"Deering Estate",title:"Daily admission",ok:true,category:null},
  {name:"Urban Air Trampoline Park",title:"Open daily",ok:true,category:null},
  {name:"Graziani Family Christmas Lights",title:"Nightly display",ok:true,category:"display"},
 ];
 for(const r of rows){
  assert.equal(passesInclusionTest(r.name,r.title).ok,r.ok,r.name);
  assert.equal(guessCategory(r.name,r.title),r.category,r.name);
 }
 // The Deering Estate's town resolves now (it was silently out of area).
 assert.notEqual(townCoords("Palmetto Bay, FL"),null);
 assert.equal(isPilotTown("Palmetto Bay, FL"),true);
});

test("extractOgImage: promotional art and banner shapes are not the place's photo",()=>{
 assert.equal(extractOgImage(`<meta property="og:image" content="https://example.com/tickets-on-sale-banner.jpg">`,"https://example.com/"),null);
 assert.equal(extractOgImage(`<meta property="og:image" content="https://example.com/holiday-promo.jpg">`,"https://example.com/"),null);
 assert.equal(extractOgImage(`<meta property="og:image" content="https://example.com/grounds.jpg"><meta property="og:image:width" content="1600"><meta property="og:image:height" content="400">`,"https://example.com/"),null);
 assert.equal(extractOgImage(`<meta property="og:image" content="https://example.com/grounds.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">`,"https://example.com/"),"https://example.com/grounds.jpg");
});

test("commonsLocationOk: a Commons photo must place itself at the place itself",()=>{
 // Flamingo Gardens, Davie, FL — the place itself, approximately.
 const place={lat:26.085,lon:-80.314};
 // Same name, wrong state: rejected on its own words.
 assert.equal(commonsLocationOk(place,"Fort Lauderdale, FL","File:Holiday Park.jpg A municipal park in Erie, Pennsylvania",null),false);
 // The file's description names the place's actual town: accepted.
 assert.equal(commonsLocationOk(null,"Coconut Creek, FL","File:Morpho didius 1zz.jpg Location taken: Butterfly World, Coconut Creek, FL USA",null),true);
 // Coordinates AT the place (within a couple of miles): accepted.
 assert.equal(COMMONS_NEAR_MI,2);
 assert.equal(commonsLocationOk(place,"Davie, FL","File:Gardens.jpg",{lat:26.09,lon:-80.32}),true);
 // Coordinates merely in the region no longer pass: Miami is ~13 miles from
 // the place, and the old rule (60 miles around the town) waved it through.
 assert.equal(commonsLocationOk(place,"Davie, FL","File:Some park.jpg",{lat:25.79,lon:-80.13}),false);
 // "Florida" alone is no fallback at all — Holiday, FL is a real town 200
 // miles away, and its coordinates don't save it either.
 assert.equal(commonsLocationOk(place,"Davie, FL","File:Gardens.jpg A botanical garden in Florida",null),false);
 assert.equal(commonsLocationOk(place,"Davie, FL","File:Gardens.jpg A garden in Holiday, Florida",{lat:28.19,lon:-82.74}),false);
 // No place coordinates and no town named: nothing proves the location.
 assert.equal(commonsLocationOk(null,"Davie, FL","File:Gardens.jpg A lovely garden",null),false);
});

test("seasonWindow and seasonState: a display shows only inside Nov 1 – Jan 1",()=>{
 assert.deepEqual(seasonWindow(new Date(2026,11,27)),{start:"2026-11-01",until:"2027-01-01"});
 assert.deepEqual(seasonWindow(new Date(2027,0,1)),{start:"2026-11-01",until:"2027-01-01"});
 assert.deepEqual(seasonWindow(new Date(2027,0,15)),{start:"2027-11-01",until:"2028-01-01"});
 assert.deepEqual(seasonWindow(new Date(2027,5,15)),{start:"2027-11-01",until:"2028-01-01"});
 assert.equal(seasonState("2026-12-27","2026-11-01","2027-01-01"),"in");
 assert.equal(seasonState("2026-10-15","2026-11-01","2027-01-01"),"before");
 assert.equal(seasonState("2027-01-15","2026-11-01","2027-01-01"),"after");
 assert.equal(seasonState("2026-12-27",null,null),"none");
});

test("publishGate: the verify decision against page data",()=>{
 // Nothing publishes without verified hours — it waits in needs-check.
 assert.equal(publishGate({hoursClause:null,paid:true,hasPhoto:true,isDisplay:false,inSeason:true}).status,"needs-check");
 // Unknown charging publishes as Free with the assumed-Free warning (Dec 30,
 // 2026 — the events rule): the gate no longer stalls on it. The caller
 // resolves paid:null to Free + free_assumed, so the warning is on the page —
 // never a silent Free, and never a guessed price.
 assert.equal(publishGate({hoursClause:"Daily 9am - 5pm",paid:null,hasPhoto:true,isDisplay:false,inSeason:true}).status,"published");
 assert.equal(publishGate({hoursClause:"Daily 9am - 5pm",paid:null,hasPhoto:true,isDisplay:false,inSeason:true}).reason,null);
 // The other gates still apply to an unknown-charging place: no photo is a
 // draft, an out-of-season display is a draft, and missing hours still wait
 // in needs-check — only the charging stall is gone.
 assert.equal(publishGate({hoursClause:"Daily 9am - 5pm",paid:null,hasPhoto:false,isDisplay:false,inSeason:true}).status,"draft");
 assert.equal(publishGate({hoursClause:"Nightly 6pm - 10pm",paid:null,hasPhoto:true,isDisplay:true,inSeason:false}).status,"draft");
 assert.equal(publishGate({hoursClause:null,paid:null,hasPhoto:true,isDisplay:false,inSeason:true}).status,"needs-check");
 // No photo: a draft, never in browse.
 assert.equal(publishGate({hoursClause:"Daily 9am - 5pm",paid:true,hasPhoto:false,isDisplay:false,inSeason:true}).status,"draft");
 // A display outside its season: a draft until November.
 assert.equal(publishGate({hoursClause:"Nightly 6pm - 10pm",paid:false,hasPhoto:true,isDisplay:true,inSeason:false}).status,"draft");
 // Everything verified, in season: published.
 assert.equal(publishGate({hoursClause:"Daily 9am - 5pm",paid:true,hasPhoto:true,isDisplay:false,inSeason:true}).status,"published");
 assert.equal(publishGate({hoursClause:"Nightly 6pm - 10pm",paid:false,hasPhoto:true,isDisplay:true,inSeason:true}).status,"published");
});

test("reverifyDecision: the re-check flags, it never overwrites",()=>{
 assert.deepEqual(reverifyDecision("Daily 9am - 5pm · from $24","Daily 9am - 5pm · from $24"),{action:"unchanged"});
 const changed=reverifyDecision("Daily 9am - 5pm · from $24","Daily 9am - 6pm · from $26");
 assert.equal(changed.action,"flag");
 // A page whose hours stopped reading flags too — it must not replace a
 // good stored summary with "Hours not published".
 const unreadable=reverifyDecision("Daily 9am - 5pm · from $24","Hours not published");
 assert.equal(unreadable.action,"flag");
});

test("extractHoursLink and descriptionFromPage: the hours page, and a real description",()=>{
 const html=`<a href="/visit/hours">Hours &amp; Admission</a><a href="/parties">Parties</a>`;
 assert.equal(extractHoursLink(html,"https://example.com/"),"https://example.com/visit/hours");
 assert.equal(extractHoursLink(`<a href="/about">About us</a>`,"https://example.com/"),null);
 // A marketing blurb is not a description.
 assert.equal(extractMetaDescription(`<meta name="description" content="Buy tickets now and save!">`),null);
 assert.equal(descriptionFromPage("",`Short line\nA lovely botanical garden with shaded paths, a butterfly house and room to wander all afternoon long.`),"A lovely botanical garden with shaded paths, a butterfly house and room to wander all afternoon long.");
 assert.equal(descriptionFromPage("",`Nothing substantial here`), "");
});

test("hoursClauseFromText: open access with no clock times still verifies",()=>{
 assert.equal(hoursClauseFromText("Open daily from dawn to dusk"),"Open daily from dawn to dusk");
 assert.equal(hoursClauseFromText("The park is open 24 hours"),"The park is open 24 hours");
});

test("reverifyPlan: guess against guess — the first run baselines, a change flags once",()=>{
 // No saved reading yet: the first run establishes the baseline and never
 // flags — this is what stops the 10 hand-written places (whose stored
 // summaries a guess will never match word for word) from being flagged on
 // the first run and forever after. An unflagged baseline earns the check
 // date: the reading was just taken and matches nothing stale.
 assert.deepEqual(reverifyPlan(null,"Daily 9am - 5pm · from $24",false),{action:"baseline",note:null,advanceChecked:true,clearFlag:false});
 assert.deepEqual(reverifyPlan("","Daily 9am - 5pm · from $24",false),{action:"baseline",note:null,advanceChecked:true,clearFlag:false});
 // Same reading as last time, no flag: nothing happened, check date moves.
 assert.deepEqual(reverifyPlan("Daily 9am - 5pm · from $24","Daily 9am - 5pm · from $24",false),{action:"unchanged",note:null,advanceChecked:true,clearFlag:false});
 // The page's reading actually changed since the last guess: flag — and
 // flagging never earns the check date. (The caller saves the new reading
 // either way, so it flags once, not nightly.)
 const changed=reverifyPlan("Daily 9am - 5pm · from $24","Daily 9am - 6pm · from $26",false);
 assert.equal(changed.action,"flag");
 assert.equal(changed.advanceChecked,false);
 assert.ok(changed.note);
 assert.equal(reverifyPlan("Daily 9am - 5pm · from $24","Hours not published",false).action,"flag");
});

test("reverifyPlan: a flag persists — an unchanged reading never clears it or moves the check date",()=>{
 // Day 1: the page changes, so the place is flagged and the new reading is
 // saved. Day 2: the page matches that saved reading — but the stored
 // summary was never updated, so the flag must STAY (the caller keeps
 // verify_note when note is null) and the check date must NOT move. Before
 // this fix, day 2 counted as "unchanged" and cleared both, so the warning
 // vanished after a day while the summary stayed stale.
 const day2=reverifyPlan("Daily 9am - 6pm · from $26","Daily 9am - 6pm · from $26",true);
 assert.deepEqual(day2,{action:"unchanged",note:null,advanceChecked:false,clearFlag:false});
 // The page changes AGAIN while flagged: the note updates to the newest
 // reading, and the check date still does not move.
 const again=reverifyPlan("Daily 9am - 6pm · from $26","Daily 10am - 6pm · from $26",true);
 assert.equal(again.action,"flag");
 assert.equal(again.advanceChecked,false);
 assert.ok(again.note&&again.note.includes("10am"));
 // A place flagged before any reading existed (e.g. by a failed fetch):
 // the baseline run saves the reading but neither clears the flag nor
 // moves the check date.
 assert.deepEqual(reverifyPlan(null,"Daily 9am - 5pm · from $24",true),{action:"baseline",note:null,advanceChecked:false,clearFlag:false});
});

test("reverifyPlan: an unreachable flag auto-clears when the site loads again and the reading matches",()=>{
 // The block was temporary: the site 403'd for a day (an unreachable flag),
 // then loads again and the fresh reading equals the saved one — the place
 // is back to its confirmed state, so the flag clears on its own and the
 // check date advances (this run genuinely re-confirmed the place).
 const back=reverifyPlan("Daily 9am - 5pm · from $24","Daily 9am - 5pm · from $24",true,"site unreachable (HTTP 403)");
 assert.deepEqual(back,{action:"unchanged",note:null,advanceChecked:true,clearFlag:true});
 // The site loads again but the reading DIFFERS from the saved one: the
 // place stays flagged — now as a change, with the note updated to the
 // newest reading — and a change flag never auto-clears.
 const differs=reverifyPlan("Daily 9am - 5pm · from $24","Daily 9am - 6pm · from $26",true,"site unreachable (HTTP 403)");
 assert.equal(differs.action,"flag");
 assert.equal(differs.clearFlag,false);
 assert.equal(differs.advanceChecked,false);
 assert.ok(differs.note&&differs.note.includes("6pm"));
 // A CHANGE flag with a matching reading never auto-clears: it still takes
 // an admin clear or a summary update.
 const change=reverifyPlan("Daily 9am - 6pm · from $26","Daily 9am - 6pm · from $26",true,'the place\'s page now reads "Daily 9am - 6pm · from $26" (last reading: "Daily 9am - 5pm · from $24")');
 assert.deepEqual(change,{action:"unchanged",note:null,advanceChecked:false,clearFlag:false});
 // Seasonal flags never auto-clear either.
 const seasonal=reverifyPlan("Daily 9am - 5pm · from $24","Daily 9am - 5pm · from $24",true,"no sign of this season on its page — stays hidden until the page shows this season's year or dates");
 assert.equal(seasonal.clearFlag,false);
 assert.equal(seasonal.advanceChecked,false);
 // No saved reading yet: nothing to match, so even an unreachable flag
 // survives the baseline run (the next run can match and clear it).
 const baseline=reverifyPlan(null,"Daily 9am - 5pm · from $24",true,"site unreachable (HTTP 403)");
 assert.deepEqual(baseline,{action:"baseline",note:null,advanceChecked:false,clearFlag:false});
});

test("isUnreachableFlag: only fetch-failure notes classify — a second failure keeps the class",()=>{
 assert.equal(isUnreachableFlag("site unreachable (HTTP 403)"),true);
 assert.equal(isUnreachableFlag("site unreachable (fetch failed)"),true);
 // A later run that fails to fetch again re-flags with a fresh fetch
 // reason: still the unreachable class, so nothing clears on that run and
 // a future successful match can still auto-clear the flag.
 assert.equal(isUnreachableFlag("site unreachable (HTTP 503)"),true);
 // Change, seasonal and missing-page notes are not unreachable flags.
 assert.equal(isUnreachableFlag("the place's page no longer shows readable hours — check it"),false);
 assert.equal(isUnreachableFlag("no hours page on file"),false);
 assert.equal(isUnreachableFlag("display not listed on its page — check"),false);
 assert.equal(isUnreachableFlag("no sign of this season on its page — stays hidden until the page shows this season's year or dates"),false);
 assert.equal(isUnreachableFlag(null),false);
 assert.equal(isUnreachableFlag(""),false);
});

test("summaryWriteClearsFlag: a flag clears only when the summary actually changes",()=>{
 // The same summary written again (an admin saving other fields, the
 // upsert re-computing the same line): the flag stays.
 assert.equal(summaryWriteClearsFlag("Daily 9am - 5pm","Daily 9am - 5pm"),false);
 assert.equal(summaryWriteClearsFlag(null,null),false);
 // A genuinely new summary — via the admin save or the pipeline upsert —
 // is the flag's resolution: it clears.
 assert.equal(summaryWriteClearsFlag("Daily 9am - 5pm","Daily 9am - 6pm"),true);
 assert.equal(summaryWriteClearsFlag(null,"Daily 9am - 5pm"),true);
 assert.equal(summaryWriteClearsFlag("Daily 9am - 5pm",null),true);
});

test("commonsFileIsPhoto: only real photo files — no logos, maps, seals, diagrams or documents",()=>{
 // An SVG logo whose categories name the town passes the name and
 // location checks — it must die here, on the file itself. (Its rendered
 // thumbnail is a PNG, so the check reads the file's title, not the
 // thumbnail URL's extension.)
 assert.equal(commonsFileIsPhoto("File:Zoo Miami logo.svg"),false);
 // The word alone rejects it even in a photo format.
 assert.equal(commonsFileIsPhoto("File:Zoo Miami logo.jpg"),false);
 // A map is a map even as a PNG; seals and diagrams are graphics too.
 assert.equal(commonsFileIsPhoto("File:Location map of Zoo Miami.png"),false);
 assert.equal(commonsFileIsPhoto("File:Flamingo Gardens seal.png"),false);
 assert.equal(commonsFileIsPhoto("File:Flamingo Gardens diagram.jpg"),false);
 // Documents and other media are not photos.
 assert.equal(commonsFileIsPhoto("File:Zoo Miami brochure.pdf"),false);
 assert.equal(commonsFileIsPhoto("File:Zoo Miami grounds.tif"),false);
 assert.equal(commonsFileIsPhoto("File:Zoo Miami tour.webm"),false);
 // Ordinary photos pass, in any whitelisted format.
 assert.equal(commonsFileIsPhoto("File:Zoo Miami entrance.jpg"),true);
 assert.equal(commonsFileIsPhoto("File:Flamingo Gardens peacock.JPEG"),true);
 assert.equal(commonsFileIsPhoto("File:Butterfly World atrium.png"),true);
 assert.equal(commonsFileIsPhoto("File:Deering Estate lawn.webp"),true);
 // Whole words only: "Maple" contains "map" but is not the word "map".
 assert.equal(commonsFileIsPhoto("File:Maple Grove pavilion.jpg"),true);
});

test("seasonEvidenceOk: a display returns only on this season's year or dates",()=>{
 const today="2026-12-27"; // the 2026 season: Nov 1, 2026 – Jan 1, 2027
 // This season's year, named as this season's.
 assert.equal(seasonEvidenceOk("Graziani Family Christmas Lights — our 2026 display opens nightly at 6pm",today),true);
 assert.equal(seasonEvidenceOk("Christmas Lights 2026 — the best year yet",today),true);
 // Real dates belonging to this season, written out, numeric, or ISO.
 assert.equal(seasonEvidenceOk("Open December 25, 2026 from 6pm to 10pm",today),true);
 assert.equal(seasonEvidenceOk("The display runs through Jan 1, 2027",today),true);
 assert.equal(seasonEvidenceOk("Now showing 11/28/2026 – 1/1/2027",today),true);
 assert.equal(seasonEvidenceOk("Display dates: 2026-12-20 to 2027-01-01",today),true);
 // A page that merely still lists the display — last season's page, never
 // updated — is not evidence. Neither are bare recurring dates (no year),
 // an old year, or a bare © year with no seasonal word near it.
 assert.equal(seasonEvidenceOk("Graziani Family Christmas Lights — a beloved neighborhood display, open nightly in December",today),false);
 assert.equal(seasonEvidenceOk("Open Nov 27 – Dec 31, nightly 6pm – 10pm",today),false);
 assert.equal(seasonEvidenceOk("Our 2024 display was the best yet — thanks for visiting!",today),false);
 assert.equal(seasonEvidenceOk("© 2026 Graziani. All rights reserved.",today),false);
 // Next season's evidence doesn't count for this one, and vice versa.
 assert.equal(seasonEvidenceOk("Christmas Lights 2027 — coming next year",today),false);
 assert.equal(seasonEvidenceOk("Christmas Lights 2026 — our display opens nightly","2027-12-10"),false);
 assert.equal(seasonEvidenceOk("Christmas Lights 2027 — our display opens nightly","2027-12-10"),true);
});

test("closeNameMatch: a longer name for the same place is not a second place",()=>{
 assert.deepEqual(placeNameKey("Flamingo Gardens & Wildlife Sanctuary"),["flamingo","gardens","wildlife","sanctuary"]);
 assert.deepEqual(placeNameKey("The Museum of Discovery"),["museum","discovery"]);
 // The curated place and the same place with a descriptor added.
 assert.equal(closeNameMatch("Flamingo Gardens & Wildlife Sanctuary","Flamingo Gardens"),true);
 assert.equal(closeNameMatch("Flamingo Gardens","Flamingo Gardens & Wildlife Sanctuary"),true);
 // Word order doesn't matter; exact names match too.
 assert.equal(closeNameMatch("Zoo Miami","Miami Zoo"),true);
 assert.equal(closeNameMatch("Flamingo Gardens","Flamingo Gardens"),true);
 // A different distinctive word is a different place.
 assert.equal(closeNameMatch("Flamingo Gardens","Flamingo Park"),false);
 assert.equal(closeNameMatch("Zoo Miami","Zoo Tampa"),false);
 assert.equal(closeNameMatch("Butterfly World","Butterfly Garden"),false);
});

test("photoAspectOk: the banner test on measured dimensions",()=>{
 // A normal photo shape passes; a wide banner fails — measured, not declared.
 assert.equal(photoAspectOk(1200,630),true);
 assert.equal(photoAspectOk(1600,500),true); // exactly 3.2:1 still passes
 assert.equal(photoAspectOk(1600,400),false); // 4:1 — a banner
 assert.equal(photoAspectOk(2400,600),false);
 // Unmeasurable is unbelievable.
 assert.equal(photoAspectOk(0,0),false);
 assert.equal(photoAspectOk(1200,0),false);
});

test("verifyRank: publishable pilot candidates first, free skips and retries last",()=>{
 // New, categorized, in the pilot area — the rows a run exists for.
 assert.equal(verifyRank({status:"new",category:"garden",town:"Pinecrest, FL"}),0);
 // New, categorized, town not yet known — it may still be a pilot place.
 // (A town string that resolves to no coordinates counts as unknown too.)
 assert.equal(verifyRank({status:"new",category:"garden",town:null}),0);
 assert.equal(verifyRank({status:"new",category:"garden",town:"Nowhere, ZZ"}),0);
 // New, categorized, town known to be outside the pilot: "Orlando, FL"
 // resolves in CITY_COORDS, ~195 mi from the Sunrise pilot center, so the
 // row will skip for free — behind everything that could publish.
 assert.equal(verifyRank({status:"new",category:"museum",town:"Orlando, FL"}),1);
 // New with no category guess: may still resolve a town and skip, so it
 // follows the categorized rows either way.
 assert.equal(verifyRank({status:"new",category:null,town:"Pinecrest, FL"}),2);
 assert.equal(verifyRank({status:"new",category:null,town:null}),2);
 // Retries last, categorized first.
 assert.equal(verifyRank({status:"failed",category:"zoo",town:"Sunrise, FL"}),3);
 assert.equal(verifyRank({status:"draft",category:"zoo",town:"Sunrise, FL"}),3);
 assert.equal(verifyRank({status:"failed",category:null,town:null}),4);
 assert.equal(verifyRank({status:"draft",category:null,town:null}),4);
 // A needs-check row stuck on "charging unknown" ranks with the retries —
 // runVerify picks it up again under the Dec 30, 2026 rule, so the rows that
 // stalled on charging alone publish instead of staying stuck.
 assert.equal(verifyRank({status:"needs-check",category:"zoo",town:"Sunrise, FL"}),3);
 assert.equal(verifyRank({status:"needs-check",category:null,town:null}),4);
});

test("verifyRank: a mixed queue sorts publishable-first",()=>{
 const rows=[
  {status:"failed",category:null,town:null},
  {status:"new",category:"museum",town:"Orlando, FL"},
  {status:"new",category:null,town:null},
  {status:"new",category:"garden",town:"Pinecrest, FL"},
  {status:"failed",category:"zoo",town:"Sunrise, FL"},
  {status:"new",category:"farm",town:null},
 ];
 const sorted=[...rows].sort((a,b)=>verifyRank(a)-verifyRank(b));
 assert.deepEqual(sorted.map(r=>verifyRank(r)),[0,0,1,2,3,4]);
 assert.equal(sorted[0].town,"Pinecrest, FL");
 assert.equal(sorted[sorted.length-1].status,"failed");
});

test("guessCategory: the Dec 28 broadening — signal words the first list missed",()=>{
 // The Dec 27 live run stalled on names whose signal word was not in the
 // list at all. A Smithsonian is a museum even when the word "museum" is
 // not in its name.
 assert.equal(guessCategory("Smithsonian Institution Building",""),"museum");
 assert.equal(guessCategory("Smithsonian Marine Station",""),"museum");
 assert.equal(guessCategory("International Swimming Hall of Fame",""),"museum");
 assert.equal(guessCategory("Hillsboro Inlet Lighthouse",""),"museum");
 assert.equal(guessCategory("Coral Castle",""),"museum");
 assert.equal(guessCategory("Fort Foster",""),"museum");
 // South Florida's zoo vocabulary: safaris, jungles and seaquariums are
 // zoos & aquariums even with no "zoo" or "aquarium" in the name.
 assert.equal(guessCategory("Lion Country Safari",""),"zoo");
 assert.equal(guessCategory("Miami Seaquarium",""),"zoo");
 assert.equal(guessCategory("Monkey Jungle",""),"zoo");
 assert.equal(guessCategory("Gatorland",""),"zoo");
 assert.equal(guessCategory("National Aviary",""),"zoo");
 // A wildlife refuge is parks & nature, never the zoo its "wildlife"
 // would otherwise claim.
 assert.equal(guessCategory("J.N. Ding Darling National Wildlife Refuge",""),"park");
 assert.equal(guessCategory("Cornell Lab of Ornithology",""),"park");
 // Gardens, farms and beaches under their other names.
 assert.equal(guessCategory("Botanica Wichita",""),"garden");
 assert.equal(guessCategory("Garfield Park Conservatory",""),"garden");
 assert.equal(guessCategory("Schnebly Redland's Winery",""),"farm");
 assert.equal(guessCategory("Canaveral National Seashore",""),"beach");
 // The title is a signal too, when the name alone carries none.
 assert.equal(guessCategory("The Kampong","Botanical garden tours"),"garden");
});

test("guessCategory: the broadening guesses nothing new from no signal",()=>{
 // The other half of the Dec 27 stalls: bare institutions and governments
 // are not places with a category, and they still guess nothing.
 assert.equal(guessCategory("Cornell University",""),null);
 assert.equal(guessCategory("University of Georgia",""),null);
 assert.equal(guessCategory("University of Delaware",""),null);
 assert.equal(guessCategory("Arlington County",""),null);
 // "Fort" the city is not a fort: a Fort Lauderdale location line in the
 // title must not turn an unsignalled place into a museum.
 assert.equal(guessCategory("Sunset Marina","Boat rentals in Fort Lauderdale"),null);
 // An estate is still not a signal (Deering Estate waits, as before).
 assert.equal(guessCategory("Deering Estate","Daily admission"),null);
});

test("passesInclusionTest: library branches and listing sites are not places",()=>{
 // Library branches whose names never say "library" (the Dec 29, 2026
 // queue: Broward and Miami-Dade name their branches "X Branch", and the
 // old test only knew the word "library" — they slipped in as farms).
 assert.equal(passesInclusionTest("Davie/Cooper City Branch","").ok,false);
 assert.equal(passesInclusionTest("Imperial Point Branch","").ok,false);
 assert.equal(passesInclusionTest("Wall Township Branch","").ok,false);
 const branch=passesInclusionTest("Davie/Cooper City Branch","");
 assert.equal(branch.ok,false);
 if(!branch.ok)assert.equal(branch.reason,"library branch (event venue, not a Place)");
 // A name that merely STARTS with the word is a place, not a branch.
 assert.equal(passesInclusionTest("Branch Brook Park","").ok,true);
 // Aggregators and guides: the brand is a source, not a place — its city
 // pages and listicles name no place at all.
 assert.equal(passesInclusionTest("AllEvents","").ok,false);
 assert.equal(passesInclusionTest("Mommy Poppins","").ok,false);
 assert.equal(passesInclusionTest("FundayFinder","").ok,false);
 assert.equal(passesInclusionTest("Noelly Christmas Lights","").ok,false);
 const aggregator=passesInclusionTest("AllEvents","");
 assert.equal(aggregator.ok,false);
 if(!aggregator.ok)assert.equal(aggregator.reason,"aggregator or listing site, not a place");
 // A listicle title names a page of listings, not a place.
 assert.equal(passesInclusionTest("Miami Events Guide","Events in Miami").ok,false);
 assert.equal(passesInclusionTest("Miami Events Guide","Things to do in Miami this weekend").ok,false);
 // Real places still pass, with ordinary listing titles.
 assert.equal(passesInclusionTest("Zoo Miami","Daily admission").ok,true);
 assert.equal(passesInclusionTest("Tinez Farms","Open daily").ok,true);
});

test("verifyAttemptCounts: only a fetched, evaluated candidate spends an attempt",()=>{
 // Gate resolutions (free:true) never count: the candidate was never
 // fetched, so junk that can never publish can't spend the day's cap.
 assert.equal(verifyAttemptCounts({status:"needs-check",slug:null,reason:"no town on file",free:true}),false);
 assert.equal(verifyAttemptCounts({status:"needs-check",slug:null,reason:"no category guess",free:true}),false);
 assert.equal(verifyAttemptCounts({status:"needs-check",slug:null,reason:"no website on file",free:true}),false);
 assert.equal(verifyAttemptCounts({status:"rejected",slug:null,reason:"library branch (event venue, not a Place)",free:true}),false);
 // An out-of-area skip never counts either (the original free outcome).
 assert.equal(verifyAttemptCounts({status:"skipped",slug:null,reason:"outside the south-florida pilot (Orlando, FL)"}),false);
 // Everything past the fetch counts, whatever the verdict.
 assert.equal(verifyAttemptCounts({status:"needs-check",slug:null,reason:"no hours found on the place's site"}),true);
 assert.equal(verifyAttemptCounts({status:"failed",slug:null,reason:"site unreachable (HTTP 403)"}),true);
 assert.equal(verifyAttemptCounts({status:"published",slug:"zoo-miami",reason:null}),true);
 assert.equal(verifyAttemptCounts({status:"draft",slug:null,reason:"no verified photo — saved as draft"}),true);
});

test("candidate upsert: a re-mine refreshes last_seen only — the verify order never moves",()=>{
 const conflict=CANDIDATE_UPSERT_SQL.slice(CANDIDATE_UPSERT_SQL.indexOf("on conflict"));
 // last_seen advances (the lead was seen again); updated_at and first_seen
 // do not — the verify batch orders by them, so a daily re-mine used to
 // reshuffle the queue and starve the rows behind the freshly re-seen
 // ones. A re-mined candidate keeps its verify-order position.
 assert.ok(conflict.includes("last_seen=now()"));
 assert.ok(!conflict.includes("updated_at"));
 assert.ok(!conflict.includes("first_seen"));
 // A row the inclusion test now rejects is rejected on re-sight while it
 // is still waiting (new / needs-check / failed), so the stalled backlog
 // drains at mine time; a published or draft row is never downgraded.
 assert.ok(conflict.includes("excluded.status='rejected'"));
 assert.ok(conflict.includes("place_candidates.status in ('new','needs-check','failed')"));
});

test("photoRetryDue: a photo that never stored, or whose last fetch failed, is due a retry",()=>{
 // No stored copy yet (the draft the photo gate is holding): due, whatever the status note says.
 assert.equal(photoRetryDue({category:"farm",photo_url:"https://x/p.jpg",image_url:null,photo_status:null}),true);
 assert.equal(photoRetryDue({category:"farm",photo_url:"https://x/p.jpg",image_url:"",photo_status:"failed: could not store that photo"}),true);
 // Stored copy exists but a later re-fetch failed: the admin button would retry it, so the queue does too.
 assert.equal(photoRetryDue({category:"farm",photo_url:"https://x/p.jpg",image_url:"/img/a",photo_status:"failed: 404"}),true);
 // Stored and healthy: not due.
 assert.equal(photoRetryDue({category:"farm",photo_url:"https://x/p.jpg",image_url:"/img/a",photo_status:"stored"}),false);
 assert.equal(photoRetryDue({category:"farm",photo_url:"https://x/p.jpg",image_url:"/img/a",photo_status:null}),false);
 // Nothing to fetch, or a seasonal display (its re-check gates on season evidence, not the photo).
 assert.equal(photoRetryDue({category:"farm",photo_url:"",image_url:null,photo_status:null}),false);
 assert.equal(photoRetryDue({category:"farm",photo_url:null,image_url:null,photo_status:"failed: x"}),false);
 assert.equal(photoRetryDue({category:"display",photo_url:"https://x/p.jpg",image_url:null,photo_status:null}),false);
});

test("reverifyQueue: flagged first, then displays, then the rotation — deduped, cap never cuts flags",()=>{
 const f=[{slug:"flag-b"},{slug:"flag-a"}],d=[{slug:"disp-1"},{slug:"flag-a"}],r=[{slug:"old-1"},{slug:"disp-1"},{slug:"old-2"}];
 assert.deepEqual(reverifyQueue(f,d,r,50).map(x=>x.slug),["flag-b","flag-a","disp-1","old-1","old-2"]);
 // A small cap trims the rotation, never the flagged queue.
 assert.deepEqual(reverifyQueue(f,d,r,3).map(x=>x.slug),["flag-b","flag-a","disp-1"]);
 const many=Array.from({length:60},(_,i)=>({slug:`flag-${i}`}));
 assert.equal(reverifyQueue(many,[],r,50).length,60);
 // Rows without a slug can't be worked and drop out.
 assert.deepEqual(reverifyQueue([{slug:""}],[{slug:"x"}],[],10).map(x=>x.slug),["x"]);
});
