import {test} from "node:test";
import assert from "node:assert/strict";
import {sameEventCard as same,type CardLike} from "../lib/sameCard";

const ev=(title:string,o:Partial<CardLike>={}):CardLike=>({title,date:"2026-10-24",time:"18:00:00",venue:"",city:"Plantation, FL",source:"City of Plantation",...o});

test("city listing + parks post, same time and town, different wording → one event", () => {
  assert.equal(same(ev("Trunk-Or-Treat (RESIDENTS ONLY)",{venue:"City of Plantation"}),ev("Villains vs. Superheroes Trunk or Treat",{venue:"Pine Island Park",source:"Plantation Parks & Rec · Instagram"})),true);
});
test("two hosts' Trunk or Treats in different towns or at different times → two events", () => {
  assert.equal(same(ev("Trunk or Treat",{venue:"St. Paul Lutheran Church & Pre-School",city:"Weston, FL",time:"17:00:00",source:"GoToday Community"}),ev("Trunk-Or-Treat (RESIDENTS ONLY)",{venue:"Pine Island Park"})),false);
  assert.equal(same(ev("Trunk or Treat",{venue:"Pine Island Park",source:"Plantation Parks & Rec · Instagram"}),ev("Trunk or Treat",{venue:"Pine Island Park",time:"10:00:00"})),false);
});
test("same town and time but two different named places → two events", () => {
  assert.equal(same(ev("Trunk or Treat",{venue:"Pine Island Park",source:"Plantation Parks & Rec · Instagram"}),ev("Trunk or Treat Night",{venue:"Central Park",source:"Church of Plantation · Instagram"})),false);
});
test("one shared word isn't enough for the loose rule", () => {
  assert.equal(same(ev("Halloween Party",{venue:"City of Plantation"}),ev("Halloween Dance",{venue:"Volunteer Park",source:"Plantation Parks & Rec · Instagram"})),false);
});
test("two places of one organizer at the same time stay separate (library branches)", () => {
  const lib={source:"Broward County Library",city:"Plantation, FL",time:"10:30:00"};
  assert.equal(same(ev("Toddler Story Time Fun",{...lib,venue:"Helen B. Hoffman Plantation Library"}),ev("Toddler Story Time",{...lib,venue:"West Regional Library"})),false);
});
test("existing rules still hold", () => {
  assert.equal(same(ev("Boo Bash",{venue:"ArtsPark",source:"City of Hollywood",city:"Hollywood, FL",time:"15:00:00"}),ev("Boo Bash at ArtsPark",{venue:"ArtsPark",source:"Hollywood · Instagram",city:"Hollywood, FL",time:"15:00:00"})),true);
  assert.equal(same(ev("Art Exhibit: Waves",{venue:"Gallery"}),ev("Opening Reception: Waves",{venue:"Gallery"})),false);
  assert.equal(same(ev("Trunk or Treat"),ev("Trunk or Treat",{date:"2026-10-25"})),false);
});

test("different towns don't merge just because both are a similar distance away", () => {
  assert.equal(same(ev("Trunk-Or-Treat (RESIDENTS ONLY)",{venue:"City of Plantation",time:"",distanceMiles:2.8,lat:26.1276,lng:-80.2331}),
    ev("Halloween Happenings and Trunk or Treat",{venue:"Bergeron Rodeo Grounds",city:"Davie, FL",source:"Town of Davie · Instagram",time:"10:00:00",distanceMiles:4.1,lat:26.0765,lng:-80.2521})),false);
});
test("a post placed a few blocks away in a neighboring town's listing still matches when it's the same spot", () => {
  assert.equal(same(ev("Fall Festival",{venue:"Town Center",city:"Weston, FL",time:"",lat:26.1004,lng:-80.3998}),
    ev("Fall Festival 2026",{venue:"Town Center",city:"Davie, FL",source:"Weston · Instagram",time:"16:00:00",lat:26.1010,lng:-80.3990})),true);
});

test("one place under two names (two accounts' posts) is still one event", () => {
  assert.equal(same(ev("Howl-O-Ween",{venue:"Countess deHoernle Spanish River Athletic Complex",city:"Boca Raton, FL",source:"Boca Raton Recreation · Instagram",time:"09:00:00"}),
    ev("Howl-O-Ween",{venue:"Countess de Hoernle Park",city:"Boca Raton, FL",source:"City of Boca Raton · Instagram",time:"09:00:00"})),true);
  // …but two different parks sharing only a generic word are two places
  assert.equal(same(ev("Trunk or Treat",{venue:"Pine Island Park",source:"A · Instagram"}),ev("Trunk or Treat",{venue:"Central Park",source:"B · Instagram"})),false);
});

test("same spot on the map under two venue names (round-up post vs Ticketmaster) is one event", () => {
  assert.equal(same(ev("Blake Shelton Concert",{venue:"Seminole Hard Rock Hotel",city:"Hollywood, FL",source:"The Broward Scene · Instagram",time:"20:00:00",lat:26.0517,lng:-80.2112}),
    ev("Blake Shelton",{venue:"Hard Rock Live",city:"Hollywood, FL",source:"Ticketmaster",time:"20:00:00",lat:26.0503,lng:-80.2110})),true);
});
test("a rare event name at the same place matches; ordinary words don't", () => {
  const dh={venue:"Downtown Hollywood",city:"Hollywood, FL",time:""};
  assert.equal(same(ev("Hollyweird Halloween",{...dh,source:"Hollywood Parks & Rec · Instagram"}),ev("Hollyweird Festival",{...dh,source:"The Broward Scene · Instagram"})),true);
  assert.equal(same(ev("Halloween Festival",{...dh,source:"Hollywood Parks & Rec · Instagram"}),ev("Halloween Dance",{...dh,source:"The Broward Scene · Instagram"})),false);
});
test("& and 'and' read the same", () => {
  assert.equal(same(ev("Coffee & Beats",{venue:"",city:"Fort Lauderdale, FL",source:"The Broward Scene · Instagram",time:"10:00:00"}),ev("Coffee and Beats",{venue:"",city:"Fort Lauderdale, FL",source:"Downtown Fort Lauderdale · Instagram",time:"10:00:00"})),true);
});
test("a title cut off by one lister matches the full title from another", () => {
  assert.equal(same(ev("The Carpenters Songbook: A Live Celebration",{venue:"Florida Theatre",city:"Jacksonville, FL",source:"Ticketmaster",time:"19:30:00"}),
    ev("The Carpenters Songbook - A Live Celebrati",{venue:"Florida Theatre",city:"Jacksonville, FL",source:"Downtown Vision Jacksonville",time:"19:30:00"})),true);
});

test("a site listing and the same organizer's own Instagram post merge despite different spot names", () => {
  assert.equal(same(ev("Plant Swap",{source:"Ridgewood Public Library",venue:"Ridgewood Public Library",city:"Ridgewood, NJ",time:"11:00:00"}),
    ev("Autumn Plant Swap",{source:"Ridgewood Public Library · Instagram",venue:"Maple Ave Lawn",city:"Ridgewood, NJ",time:"11:00:00"})),true);
  assert.equal(same(ev("REDRUM: The Unauthorized Musical Parody of The Shining",{source:"Dr. Phillips Center for the Performing Arts · Instagram",venue:"Alexis & Jim Pugh Theater",city:"Orlando, FL",time:""}),
    ev("REDRUM",{source:"Lake Eola Park / Downtown Orlando",venue:"Dr. Phillips Center for the Performing Arts",city:"Orlando, FL",time:"14:30:00"})),true);
});

test("one festival posted by two accounts and listed by the city (street vs park, 3 PM vs 4 PM) is one card", () => {
  const a=ev("Day of the Dead",{source:"Downtown Fort Lauderdale · Instagram",venue:"Esplanade Park",city:"Fort Lauderdale, FL",time:"15:00:00"});
  const b=ev("Day of The Dead Festival",{source:"The Broward Scene · Instagram",venue:"SW 2nd St",city:"Fort Lauderdale, FL",time:"15:00:00"});
  const c=ev("Day of the Dead Celebration",{source:"City of Fort Lauderdale",venue:"Fort Lauderdale",city:"Fort Lauderdale, FL",time:"16:00:00"});
  assert.equal(same(a,b),true);assert.equal(same(a,c),true);
  // Two different library programs an hour apart stay two.
  assert.equal(same(ev("Day of the Dead Crafts",{source:"Broward County Library",venue:"Main Library",city:"Fort Lauderdale, FL",time:"15:00:00"}),
    ev("Day of the Dead Crafts for Teens",{source:"Broward County Library",venue:"Main Library",city:"Fort Lauderdale, FL",time:"16:00:00"})),false);
});

test("a theater company's post with no place merges with the venue's listing of the same show that day", () => {
  const a=ev("Last of the Red Hot Lovers",{source:"Curtain Call Playhouse · Instagram",venue:"Curtain Call Playhouse",city:"Davie, FL",time:""});
  const b=ev("Last of the Red Hot Lovers",{source:"City of Boca Raton",venue:"Willow Theatre",city:"Boca Raton, FL",time:""});
  assert.equal(same(a,b),true);
  // A short common title in two towns stays two events.
  assert.equal(same(ev("Bingo Night",{source:"VFW Post 1 · Instagram",venue:"VFW Post 1",city:"Davie, FL"}),ev("Bingo Night",{source:"City of Boca Raton",venue:"Library",city:"Boca Raton, FL"})),false);
});

test("a show listed by downtown and by Ticketmaster (building vs its hall, same time) is one card", () => {
  assert.equal(same(ev("HAMILTON",{source:"Downtown Vision Jacksonville",venue:"Jacksonville Center for the Performing Arts",city:"Jacksonville, FL",time:"19:30:00"}),
    ev("Hamilton (Touring)",{source:"Ticketmaster",venue:"Jacksonville Center for the Performing Arts - Moran Theater",city:"Jacksonville, FL",time:"19:30:00"})),true);
});

test("Dec 5 duplicates", () => {
  const sameEventCard=same;
  const c=(o:any)=>({date:"2026-12-05",...o});
  // Santa ride: the city's post says "Tamarac neighborhoods", a round-up names the starting park
  assert.ok(sameEventCard(c({title:"Santa's Community Ride",time:"14:00:00",venue:"Tamarac neighborhoods",city:"Tamarac, FL",source:"City of Tamarac · Instagram"}),c({title:"Santa’s Community Ride and Holiday Lighting",time:"14:00:00",venue:"Caporella Park",city:"Tamarac, FL",source:"Weekend Broward · Instagram"})));
  // A downtown account's post naming Bonnet House, next to Bonnet House's own listing
  assert.ok(sameEventCard(c({title:"Celebrate Holiday Magic at the Whimsical and Historic bonnethouse Museum & Garde",time:"",venue:"Downtown Fort Lauderdale",city:"Fort Lauderdale, FL",source:"Downtown Fort Lauderdale · Instagram"}),c({title:"Holiday Magic Whimsical Wonderland",time:"17:30:00",venue:"Bonnet House Museum & Gardens",city:"Fort Lauderdale, FL",source:"Bonnet House Museum & Gardens"})));
  // One account, one parade, two names, one without a place
  assert.ok(sameEventCard(c({title:"City of Lake Worth Beach Holiday Parade",time:"18:00:00",venue:"City of Lake Worth Beach",city:"Lake Worth Beach, FL",source:"City of Lake Worth Beach · Instagram"}),c({title:"Holiday Parade: A Sweet 60th Celebration in Candyland",time:"18:00:00",venue:"Downtown Lake Worth Beach",city:"Lake Worth Beach, FL",source:"City of Lake Worth Beach · Instagram"})));
  // Same words, other order / punctuation, two listers, two building names
  assert.ok(sameEventCard(c({title:"Elf Jr. Youth Theater Production",time:"19:00:00",venue:"Alexis & Jim Pugh Theater",city:"Orlando, FL",source:"Dr. Phillips Center for the Performing Arts"}),c({title:"Youth Theater Production of Elf Jr",time:"19:00:00",venue:"Lake Eola Park",city:"Orlando, FL",source:"Lake Eola Park / Downtown Orlando"})));
  assert.ok(sameEventCard(c({title:"Dr. Seuss's How the Grinch Stole Christmas! The Musical",time:"",venue:"Children's Theatre of Charlotte",city:"Charlotte, NC",source:"Children's Theatre of Charlotte · Instagram"}),c({title:"Dr. Seuss' How the Grinch Stole Christmas! The Musical",time:"11:00:00",venue:"ImaginOn",city:"Charlotte, NC",source:"Charlotte Mecklenburg Library"})));
  // One game, two Ticketmaster listings
  assert.ok(sameEventCard(c({title:"Providence College Friars Mens Basketball vs. Fairfield University Stags Mens Basketball",time:"",venue:"Amica Mutual Pavilion",city:"Providence, RI",source:"Ticketmaster"}),c({title:"Providence College Men's Basketball vs. Fairfield Stags Men's Basketball",time:"19:00:00",venue:"Amica Mutual Pavilion",city:"Providence, RI",source:"Ticketmaster"})));
  assert.ok(!sameEventCard(c({title:"Providence College Women's Basketball vs. Fairfield Stags Women's Basketball",time:"",venue:"Amica Mutual Pavilion",city:"Providence, RI",source:"Ticketmaster"}),c({title:"Providence College Men's Basketball vs. Fairfield Stags Men's Basketball",time:"19:00:00",venue:"Amica Mutual Pavilion",city:"Providence, RI",source:"Ticketmaster"})));
  // Same main title before the colon
  assert.ok(sameEventCard(c({title:"Tides & Tidings: A Family Holiday Celebration on Biscayne Bay",time:"10:00:00",venue:"Deering Estate",city:"Miami, FL",source:"Deering Estate"}),c({title:"Tides and Tidings: Holiday by the Bay",time:"10:00:00",venue:"Deering Estate",city:"Miami, FL",source:"Miami-Dade Public Library"})));
  // Still apart: two branches of one library, same program, same time; different events with a shared word
  assert.ok(!sameEventCard(c({title:"Lego Robotics Club",time:"16:00:00",venue:"Main Library",city:"Miami, FL",source:"Miami-Dade Public Library"}),c({title:"Robotics Club Lego",time:"16:00:00",venue:"Coral Reef Branch",city:"Miami, FL",source:"Miami-Dade Public Library"})));
  assert.ok(!sameEventCard(c({title:"Winter Tree Market",time:"10:00:00",venue:"Brooklyn Botanic Garden",city:"Brooklyn, NY",source:"Brooklyn Botanic Garden · Instagram"}),c({title:"Winter Tree ID",time:"10:00:00",venue:"Prospect Park",city:"Brooklyn, NY",source:"NYC Parks"})));
  assert.ok(!sameEventCard(c({title:"A Christmas Carol",time:"",venue:"Virginia Repertory Theatre",city:"Richmond, VA",source:"Virginia Repertory Theatre · Instagram"}),c({title:"\"The Muppet Christmas Carol\" Movie and Crafting Event",time:"14:00:00",venue:"Main Library",city:"Richmond, VA",source:"Richmond Public Library"})));
});
