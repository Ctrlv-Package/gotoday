import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {discoveryRejection,normalize,priceFromText} from "../lib/ingestion/utils";
import {admissionForVenue,venueAdmissionPrice,EXPLICIT_FREE} from "../lib/venueAdmission";
import {fitPic} from "../app/components/homeShared";

const ev=(o:any={})=>({id:"x",title:"Test Event",city:"Davie, FL",venue:"Flamingo Gardens",date:"2026-12-12",time:"",url:"https://example.com",category:"Local",genre:"Venue Event",desc:"",tags:[],emoji:"📍",source:"Flamingo Gardens · Instagram",...o} as any);

// --- (1) Reader rule: everyday-attraction invitations are not events ---

test("the Flamingo Pond post drops as an everyday attraction (db-8658335)",()=>{
 assert.equal(discoveryRejection(ev({title:"Flamingo Pond viewing",desc:"Stop by the Flamingo Pond this weekend to see the flamingos mid-meal."})),"everyday-attraction");
});

test("a real event at the same attraction keeps: Winter Wonderland, no time stated",()=>{
 assert.equal(discoveryRejection(ev({title:"Hoffman's Chocolates Winter Wonderland",desc:"Nightly holiday light show, 5:30 to 9:30 PM. Tickets $24 adults, $17 children."})),null);
});

test("a real event at the same attraction keeps: Winter Wonderland with a time",()=>{
 assert.equal(discoveryRejection(ev({title:"Hoffman's Chocolates Winter Wonderland",time:"17:30:00",desc:"Nightly holiday light show. Tickets $24 adults, $17 children."})),null);
});

test("a timed attraction invitation keeps (a time makes it a happening)",()=>{
 assert.equal(discoveryRejection(ev({title:"Flamingo Pond viewing",time:"10:00:00",desc:"Stop by the Flamingo Pond this weekend to see the flamingos mid-meal."})),null);
});

test("a scheduled feeding keeps, even with invitation wording and no time",()=>{
 assert.equal(discoveryRejection(ev({title:"Flamingo Feeding Time",desc:"Come watch the flamingo feeding at the pond."})),null);
});

test("a Santa visit keeps: a seasonal character is a happening, not the everyday attraction",()=>{
 assert.equal(discoveryRejection(ev({title:"Selfies with Santa and Snow Showers",venue:"The Village at Gulfstream Park",desc:"Come see Santa this weekend for photos and snow showers."})),null);
});

test("a food-truck rally keeps",()=>{
 assert.equal(discoveryRejection(ev({title:"Food Truck Friday",venue:"Downtown Park",desc:"Come by this weekend for food trucks and live music."})),null);
});

test("a permanent exhibit keeps its old reason, not the new one",()=>{
 assert.equal(discoveryRejection(ev({title:"Dinosaur Hall",venue:"Museum",desc:"Ongoing. See the T-Rex."})),"passive-display");
});

test("a genuine named event with invitation wording keeps (live music in the description)",()=>{
 assert.equal(discoveryRejection(ev({title:"Jazz in the Garden",desc:"Come see live music under the trees this weekend."})),null);
});

// --- (2) Venue-paid knowledge ---

test("admissionForVenue matches names, aliases and address tails; unknown venues are null",()=>{
 assert.equal(admissionForVenue("Flamingo Gardens")?.priceText,"$24 adult (12+), $17 child (3–11), under 2 free");
 assert.equal(admissionForVenue("Flamingo Gardens, 3750 S Flamingo Rd")?.priceText,"$24 adult (12+), $17 child (3–11), under 2 free");
 assert.equal(admissionForVenue("Museum of Discovery & Science")?.priceText,"$29.50 adult, $24 child (1–12), under 1 free (online)");
 assert.equal(admissionForVenue("MODS")?.priceText,"$29.50 adult, $24 child (1–12), under 1 free (online)");
 assert.equal(admissionForVenue("Zoo Miami")?.priceText,"$30 adult (13+), $26 child (3–12), under 3 free");
 assert.equal(admissionForVenue("Butterfly World")?.priceText,"$32.50 adult (12+), $22.50 child (3–11), under 2 free (plus tax)");
 assert.equal(admissionForVenue("Volunteer Park"),null);
 assert.equal(admissionForVenue(undefined),null);
});

test("normalize applies the venue admission when the source never mentions cost",()=>{
 const n=normalize(ev({title:"Hoffman's Chocolates Winter Wonderland",time:"17:30:00",desc:"Nightly holiday light show."}));
 assert.equal(n.priceText,"$24 adult (12+), $17 child (3–11), under 2 free");
 assert.equal(n.isFree,false);
 assert.ok(n.tags.includes("Paid"));
 assert.ok(!n.tags.includes("Free"));
});

test("normalize keeps a stated price instead of the venue admission",()=>{
 const n=normalize(ev({title:"Winter Wonderland",time:"17:30:00",priceText:"$24 adult, $17 child",desc:"Tickets $24 adult, $17 child."}));
 assert.equal(n.priceText,"$24 adult, $17 child");
});

test("normalize does not apply day admission to a separately ticketed evening event",()=>{
 const n=normalize(ev({title:"Zoo Lights",venue:"Zoo Miami",time:"18:30:00",desc:"A separately ticketed evening event; day admission not included."}));
 assert.equal(n.priceText,undefined);
 assert.ok(!n.tags.includes("Paid"));
});

test("normalize does not apply admission when the listing says admission is free",()=>{
 const n=normalize(ev({title:"Free Community Day",time:"10:00:00",desc:"Free admission for everyone today."}));
 assert.equal(n.priceText,undefined);
 assert.equal(n.isFree,true);
});

test("normalize does not let a bare 'free parking' block the venue admission",()=>{
 const n=normalize(ev({title:"Garden Tour",time:"10:00:00",desc:"Guided tour of the gardens. Free parking."}));
 assert.equal(n.priceText,"$24 adult (12+), $17 child (3–11), under 2 free");
 assert.equal(n.isFree,false);
});

test("venueAdmissionPrice (serve-time fallback) agrees with normalize",()=>{
 assert.equal(venueAdmissionPrice({venue:"Flamingo Gardens",title:"Garden Tour",desc:"Guided tour."}),"$24 adult (12+), $17 child (3–11), under 2 free");
 assert.equal(venueAdmissionPrice({venue:"Flamingo Gardens",title:"Garden Tour",desc:"Guided tour.",priceText:"$10"}),null);
 assert.equal(venueAdmissionPrice({venue:"Flamingo Gardens",title:"Free Day",desc:"Free admission for everyone."}),null);
 assert.equal(venueAdmissionPrice({venue:"Volunteer Park",title:"Picnic",desc:""}),null);
});

// --- (3) Price extraction from caption text: the Hoffman case (db-7980831) ---
// The caption stated the price plainly and the listing still stored no amount. The reader
// prompt now requires it, and priceFromText is the deterministic backstop when the model
// drops it (in normalize(), in captionOnly(), and in the Instagram cache backstop).

const HOFFMAN_CAPTION="Hoffman's Chocolates Winter Wonderland is back! Stroll beneath glowing holiday displays, enjoy live entertainment, and warm up by the fire with s'mores. $24 adults (12+) | $17 children (3-11) | Free for ages 2 and under | Members save 25% on tickets. Friday night: a special performance at 7 PM.";

test("priceFromText pulls the tiered caption price verbatim, plus the free-age and member notes",()=>{
 assert.equal(priceFromText(HOFFMAN_CAPTION),"$24 adults (12+), $17 children (3-11), Free for ages 2 and under, Members save 25% on tickets");
});

test("normalize fills priceText from the description when the reader left it empty",()=>{
 const n=normalize(ev({title:"Hoffman's Chocolates Winter Wonderland",time:"17:30:00",desc:"Stroll beneath glowing holiday displays. $24 adults (12+) | $17 children (3-11) | Free for ages 2 and under | Members save 25% on tickets."}));
 assert.equal(n.priceText,"$24 adults (12+), $17 children (3-11), Free for ages 2 and under, Members save 25% on tickets");
 assert.equal(n.isFree,false);
 assert.ok(n.tags.includes("Paid"));
});

test("priceFromText ignores parking, donations and food prices, even in the same caption",()=>{
 assert.equal(priceFromText("Free parking. $5 donation at the door. $8 hot dogs."),undefined);
 assert.equal(priceFromText("Tickets $20 adults, $10 kids. Parking $5."),"Tickets $20 adults, $10 kids");
});

// --- (4) The new venue guards: what must NOT get a day-admission price stamped on it ---

test("normalize does not apply day admission to a separately ticketed night event",()=>{
 const n=normalize(ev({title:"Galactic Nights",venue:"Zoo Miami",time:"19:00:00",desc:"An evening of lights and music after dark."}));
 assert.equal(n.priceText,undefined);
 assert.ok(!n.tags.includes("Paid"));
});

test("normalize does not apply day admission to member early access",()=>{
 const n=normalize(ev({title:"Discovery Spot Member Early Access",venue:"Museum of Discovery and Science",time:"09:00:00",desc:"Members only early access. Admission is included."}));
 assert.equal(n.priceText,undefined);
});

test("normalize does not apply admission when the listing says Cost: FREE",()=>{
 const n=normalize(ev({title:"Sensory-Friendly Sunday Mornings",venue:"Museum of Discovery and Science",time:"09:00:00",desc:"Cost: FREE. A sensory-friendly morning for families."}));
 assert.equal(n.priceText,undefined);
 assert.equal(n.isFree,true);
});

test("normalize does not apply admission to the real Sensory-Friendly wording (db-6559337)",()=>{
 const n=normalize(ev({title:"Sensory-Friendly Sunday Mornings",venue:"Museum of Discovery and Science",time:"10:00:00",desc:"Fourth Sunday morning of each month. MODS offers FREE Sensory-Friendly Sunday Mornings."}));
 assert.equal(n.priceText,undefined);
 assert.equal(n.isFree,true);
 assert.ok(!n.tags.includes("Paid"));
});

test("normalize keeps a stored price of exactly Free and does not stamp admission over it",()=>{
 const n=normalize(ev({title:"Sensory-Friendly Sunday Mornings",venue:"Museum of Discovery and Science",time:"10:00:00",priceText:"Free",desc:"A sensory-friendly morning."}));
 assert.equal(n.priceText,"Free");
 assert.equal(n.isFree,true);
 assert.ok(!n.tags.includes("Paid"));
});

test("EXPLICIT_FREE matches 'offers FREE' but not free parking or free-with-admission",()=>{
 assert.ok(EXPLICIT_FREE.test("MODS offers FREE Sensory-Friendly Sunday Mornings"));
 assert.ok(!EXPLICIT_FREE.test("Guided tour. Offers free parking."));
 assert.ok(!EXPLICIT_FREE.test("Interactive STEM demonstrations. FREE with Museum admission."));
});

test("venueAdmissionPrice agrees with the guards",()=>{
 assert.equal(venueAdmissionPrice({venue:"Zoo Miami",title:"Zoo Lights",desc:"A separately ticketed evening event."}),null);
 assert.equal(venueAdmissionPrice({venue:"Museum of Discovery and Science",title:"Discovery Spot Member Early Access",desc:"Members only."}),null);
 assert.equal(venueAdmissionPrice({venue:"Museum of Discovery and Science",title:"Sensory-Friendly Sunday Mornings",desc:"Cost: FREE."}),null);
 assert.equal(venueAdmissionPrice({venue:"Museum of Discovery and Science",title:"Sensory-Friendly Sunday Mornings",desc:"MODS offers FREE Sensory-Friendly Sunday Mornings."}),null);
 assert.equal(venueAdmissionPrice({venue:"Museum of Discovery and Science",title:"Sensory-Friendly Sunday Mornings",desc:"A sensory-friendly morning.",priceText:"Free"}),null);
 // Narrow scope: "Free with Museum admission" means the program is free but admission is
 // still paid, so the admission price still applies.
 assert.equal(venueAdmissionPrice({venue:"Museum of Discovery and Science",title:"Sprouting STEM Lab",desc:"Interactive STEM demonstrations. FREE with Museum admission."}),"$29.50 adult, $24 child (1–12), under 1 free (online)");
});

// --- (5) Images: the absolute no-crop rule (Dec 12 2026) ---
// A photo is shown whole, never cover-cropped — the frame adapts to the photo. The old card
// band (aspects 1.45–2.1 filling the 16/9 frame) cover-cropped a 3:2 photo's height by ~16%.

test("fitPic shows every card photo whole, including 3:2 and 16:9",()=>{
 for(const [w,h] of [[1080,1350],[1080,1080],[1200,900],[1200,800],[1280,720],[1213,547]] as const){
  const classes=new Set<string>();
  const parent={classList:{add:(c:string)=>{classes.add(c)},toggle:(c:string,f:boolean)=>{if(f)classes.add(c);else classes.delete(c)}}};
  fitPic({naturalWidth:w,naturalHeight:h,parentElement:parent} as any);
  assert.ok(classes.has("whole"),`${w}x${h} must be whole`);
 }
});

// The no-crop guarantee, split by surface (Dec 12 2026): cards keep one uniform
// 16/9 frame with the photo whole over a blurred copy of itself (contain default,
// blur fill shown from the first paint via fitPic); the hero frame follows the
// photo's natural aspect with no blur and no fixed ratio. Cover exists only for
// the verified very-wide hero graphic.
test("CSS: cards contain over blur in one uniform frame; hero follows natural aspect; cover only for wide hero",()=>{
 const css=readFileSync(new URL("../app/globals.css",import.meta.url),"utf8");
 assert.ok(/\.pic\{[^}]*aspect-ratio:16\/9/.test(css),"cards share one uniform frame");
 assert.ok(/\.pic img\{[^}]*object-fit:contain/.test(css),"card photos default to contain");
 assert.ok(/\.pic \.picBlur\{[^}]*filter:blur\(18px\)/.test(css),"cards have the blurred fill");
 assert.ok(/\.pic\.whole \.picBlur\{[^}]*display:block/.test(css),"blur shows with the whole class");
 const heroBase=css.match(/^\.detailHero\{[^}]*\}/m);
 assert.ok(heroBase,"missing .detailHero rule");
 assert.ok(!/aspect-ratio/.test(heroBase[0]),"hero has no fixed frame");
 assert.ok(!/object-fit/.test(heroBase[0]),"hero does not letterbox");
 assert.ok(!/heroBlur/.test(css),"no blurred layer on the hero");
 assert.ok(/\.heroWrap\.wide \.detailHero\{[^}]*object-fit:cover/.test(css),"wide hero opts into cover");
 assert.ok(!/\.pic\.whole \.picMain\{[^}]*object-fit:cover/.test(css),"no card rule re-introduces cover");
});
