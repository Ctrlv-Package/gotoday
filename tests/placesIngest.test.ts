import {test} from "node:test";
import assert from "node:assert/strict";
import {placeSlug,sourcePlaceName,candidateKey,townCoords,isPilotTown,passesInclusionTest,guessCategory,isPlaceCategory,hoursClauseFromText,adultPriceFromText,buildSummaryLine,pageText,extractOgImage,extractMetaDescription,placeNameTokens,tokensMatch,nextJan1,REJECTED_RETENTION_DAYS,DAILY_ATTRACTION_REASON,PILOT_AREA} from "../lib/placesIngest";

// Automated places ingestion pipeline (Dec 27, 2026): pure helpers only.
// The DB-backed steps (mine / verify / reverify) run against the real database
// on preview, not here — these tests pin the rules that decide what becomes a
// place, so a bad guess never publishes under a wrong name, category or price.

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
