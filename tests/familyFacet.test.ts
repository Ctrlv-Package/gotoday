import {test} from "node:test";
import assert from "node:assert/strict";
import {facetsFor} from "../lib/facets";

const lib=(title:string,tags:string[],desc="")=>({title,desc,tags,source:"Broward County Library",category:"Arts & Theatre",ageMin:0,ageMax:99} as any);

test("'Everyone' at the library isn't a family outing by itself", () => {
  const f=facetsFor(lib("Yiddish Songs and Stories",["Everyone","Performances - Dance, Concerts & Theater","Free","Library","Indoor"],"Enjoy an afternoon of Yiddish songs and stories with a professional singer."));
  assert.ok(!f.includes("Family"),String(f));assert.ok(!f.includes("Kids"),String(f));
});
test("'Everyone' plus a family-type event is Family", () => {
  assert.ok(facetsFor(lib("Halloween Movie Night",["Everyone","Library"])).includes("Family"));
  assert.ok(facetsFor(lib("Bingo for Books",["Everyone"],"All ages welcome.")).includes("Family"));
  assert.ok(facetsFor(lib("Fall Craft Afternoon",["Families"])).includes("Family"));
});
test("teens + adults library programs aren't Kids", () => {
  const f=facetsFor({title:"Coffee @ The Library",desc:"Calling all lovers of books and music!",tags:["Teens","New Adults","Adults","Discussion/Lecture"],source:"Broward County Library",category:"Local",ageMin:13,ageMax:99} as any);
  assert.ok(!f.includes("Kids"),String(f));
  assert.ok(facetsFor({title:"Teen Anime Club",tags:["Teens"],source:"Broward County Library",category:"Local",ageMin:13,ageMax:17} as any).includes("Kids"));
});

test("ages written in the description win over the audience label", async ()=>{
 const {textAgeRange}=await import("../lib/ingestion/utils");
 assert.deepEqual(textAgeRange("Recommended for kids aged 7-12 get to come"),[7,12]);
 assert.deepEqual(textAgeRange("For 7-10 year olds"),[7,10]);
 assert.deepEqual(textAgeRange("children 5 to 8 years old"),[5,8]);
 assert.equal(textAgeRange("Open 10-12 pm for families"),null);
});

test("titles lose emoji and tacked-on audience notes; the note still sets the ages", async ()=>{
 const {cleanTitle,normalize,textAgeRange}=await import("../lib/ingestion/utils");
 assert.equal(cleanTitle("Halloween Storytime at City Hall. Kids 5 & under 🎃👻"),"Halloween Storytime at City Hall");
 assert.equal(cleanTitle("🎃 Trunk or Treat 🎃"),"Trunk or Treat");
 assert.equal(cleanTitle("Mr. Bill's Magic Show"),"Mr. Bill's Magic Show");
 assert.equal(cleanTitle("Movie Night - Free"),"Movie Night");
 assert.deepEqual(textAgeRange("Kids 5 & under"),[0,5]);
 const e=normalize({id:"x",title:"Halloween Storytime at City Hall. Kids 5 & under 🎃",city:"Oakland Park, FL",venue:"City Hall",date:"2026-10-27",time:"10:00:00",url:"u",category:"Family",genre:"",desc:"Join us",tags:[],emoji:"",source:"s"} as any);
 assert.equal(e.title,"Halloween Storytime at City Hall");assert.equal(e.ageMin,0);assert.equal(e.ageMax,5);
});

test("shouting titles and when-tails", async ()=>{
 const {cleanTitle}=await import("../lib/ingestion/utils");
 assert.equal(cleanTitle("MONDAY NIGHT FOOTBALL AT BAR TULIO’S BEGINNING SEPT. 14"),"Monday Night Football at Bar Tulio’s");
 assert.equal(cleanTitle("NFL WATCH PARTY WITH DJ MIKE"),"NFL Watch Party with DJ Mike");
 assert.equal(cleanTitle("Yoga on the Lawn"),"Yoga on the Lawn");
 assert.equal(cleanTitle("Movie Night starting Oct 3"),"Movie Night");
});

test("ages come out of titles but still set the ages", async ()=>{
 const {cleanTitle,normalize}=await import("../lib/ingestion/utils");
 assert.equal(cleanTitle("Scavenger Hunt, Ages 3-12 yo"),"Scavenger Hunt");
 assert.equal(cleanTitle("Lego Club (Ages 6–10)"),"Lego Club");
 assert.equal(cleanTitle("Storytime - Ages 0-5"),"Storytime");
 assert.equal(cleanTitle("Art Explorers (Grades K-5)"),"Art Explorers");
 assert.equal(cleanTitle("Teen Gaming (12-18)"),"Teen Gaming");
 assert.equal(cleanTitle("Toddler Time: Ages 2+"),"Toddler Time");
 assert.equal(cleanTitle("Ocean's 11 Movie Night"),"Ocean's 11 Movie Night");
 const e=normalize({id:"x",title:"Scavenger Hunt, Ages 3-12 yo",city:"South Orange, NJ",venue:"L",date:"2026-10-27",time:"",url:"u",category:"Family",genre:"",desc:"Children are invited",tags:["Age - 4 years"],emoji:"",source:"s"} as any);
 assert.equal(e.title,"Scavenger Hunt");assert.equal(e.ageMin,3);assert.equal(e.ageMax,12);
});

test("when-words before names and 'Begins at' venues", async ()=>{
 const {cleanTitle,normalize}=await import("../lib/ingestion/utils");
 assert.equal(cleanTitle("TOMORROW Honoring Those Who Serve and Protect"),"Honoring Those Who Serve and Protect");
 assert.equal(cleanTitle("TONIGHT: Movie in the Park"),"Movie in the Park");
 const e=normalize({id:"x",title:"Salute",city:"Tamarac, FL",venue:"Begins at Tamarac City Hall",date:"2026-10-27",time:"",url:"u",category:"Local",genre:"",desc:"x".repeat(260)+"\n📅 Tuesday, Oc",tags:[],emoji:"",source:"s"} as any);
 assert.equal(e.venue,"Tamarac City Hall");assert.ok(!e.desc.includes("Tuesday, Oc"));
});

test("animated movie nights are Kids; park movie nights with no price are Free", async ()=>{
 const {facetsFor}=await import("../lib/facets");
 const f=facetsFor({title:"ArtsPpark Movie Night - Toy Story 5",desc:"Movie Night every Friday 8PM. Bring your chairs and blankets!",source:"ArtsPark at Young Circle · Instagram",venue:"ArtsPark @ Young Circle Amphitheater",tags:["Family","Local","Outdoor"]} as any);
 assert.ok(f.includes("Kids"));assert.ok(f.includes("Free"));
 const g=facetsFor({title:"Movie Night: Oppenheimer",desc:"Rated R",source:"City of Weston",tags:[]} as any);
 assert.ok(!g.includes("Kids"));
 const h=facetsFor({title:"Movie in the Park: Moana",desc:"Tickets $5 at the gate",source:"City of Weston",tags:[]} as any);
 assert.ok(h.includes("Kids"));assert.ok(!h.includes("Free"));
 const k=facetsFor({title:"Dinner and a Movie at the Cinema",desc:"PG-13 action film",source:"Regal Cinema",tags:[]} as any);
 assert.ok(!k.includes("Kids"));
});

// Only government sources (city, town, county, parks & rec) and family places (zoos, children's museums) get Family by
// default. Bars, restaurants, business districts and venue Instagram accounts have to say so.
test("venue and bar posts aren't Family by default; city and zoo events are", () => {
  const f=(title:string,source:string,desc="",venue="")=>facetsFor({title,source,desc,tags:[],venue} as any);
  assert.ok(!f("Sunday Drag Brunch","Wynwood","Join us Sunday for our fabulous drag brunch!").includes("Family"));
  assert.ok(!f("NFL Sunday Ticket in Wynwood Miami | Watch Every Game at Grails","Wynwood","Looking for the best place to watch NFL Sunday football?").includes("Family"));
  assert.ok(!f("Día de los Muertos Brunch at Bar Tulio’s","Wynwood","Brunch specials all day.").includes("Family"));
  assert.ok(!f("Last of the Red Hot Lovers","City of Sunrise","A Neil Simon comedy.","Sunrise Civic Center Theatre").includes("Family"));
  assert.ok(!f("Shopping Sunday","The Village at Gulfstream Park · Instagram","Sales all day.").includes("Family"));
  assert.ok(f("Dream Car Classic Car Show","City of Hollywood","Classic cars on display.").includes("Family"));
  assert.ok(f("Guided Nature Walk","Broward County Parks","Walk the trail with a naturalist.").includes("Family"));
  assert.ok(f("Animal Encounters","Brevard Zoo","Meet the animals.").includes("Family"));
});
test("a community theater's play listed by a city isn't Family/Kids", () => {
  const f=(source:string,tags:string[],venue:string,desc="Presented by Curtain Call Playhouse")=>facetsFor({title:"Last of the Red Hot Lovers",source,desc,tags,venue} as any);
  assert.ok(!f("City of Sunrise",["Local"],"City of Sunrise").includes("Family"));
  assert.ok(!f("City of Boca Raton",["Family","Kids","Local"],"City of Boca Raton").includes("Kids"));
  assert.ok(facetsFor({title:"Annie Jr.",source:"City of Sunrise",desc:"A kids' musical presented by Curtain Call Playhouse youth company",tags:[],venue:"Sunrise Civic Center Theatre"} as any).includes("Kids"));
});
test("brunch, dinner and sports-bar listings aren't Free unless they say so", () => {
  const f=(title:string,source:string,desc:string)=>facetsFor({title,source,desc,tags:["Free"],isFree:true} as any);
  assert.ok(!f("Sunday Drag Brunch","Wynwood","Join us Sunday for our fabulous drag brunch! Book now.").includes("Free"));
  assert.ok(!f("NFL Sunday Ticket in Wynwood Miami | Watch Every Game at Grails","Wynwood","The best place to watch NFL Sunday football. Drink specials.").includes("Free"));
  assert.ok(f("Free Pancake Breakfast with Santa","Wynwood","Bring the kids.").includes("Free"));
  assert.ok(f("Community Pancake Breakfast","City of Weston","Join your neighbors.").includes("Free"));
  assert.ok(f("Jazz Night","Wynwood","Live jazz, no cover.").includes("Free"));
});
test("teens + adults programs (Young Adult (12-18) + Adult (19+)) aren't Kids; a teen-only one is", () => {
  const f=(tags:string[],ageMin?:number,ageMax?:number)=>facetsFor({title:"Dungeons & Dragons Club",source:"Miami-Dade Public Library",desc:"Roll for initiative!",tags,ageMin,ageMax} as any);
  assert.ok(!f(["Young Adult (12-18)","Adult (19+)","Games","Library"],12,99).includes("Kids"));
  assert.ok(f(["Young Adult (12-18)","Games","Library"],12,18).includes("Kids"));
  assert.ok(!facetsFor({title:"Concert: Rahsaan Cruse Jr. & Trio",source:"Plainview-Old Bethpage Public Library",desc:"Jazz.",tags:[]} as any).includes("Kids"));
});
test("'Jr.' in a description is a name, not a kids' word; R-rated is adult; art films named after tales aren't kids' movies", () => {
  const f=(title:string,desc:string,tags:string[]=[],src="Broadway at the Beach",ageMin?:number,ageMax?:number)=>facetsFor({title,desc,tags,source:src,ageMin,ageMax} as any);
  const R=f("R-Rated Comic Hypnosis at Wonders Theatre","Join Frank Santos Jr. the R-Rated Comic Hypnotist.");
  assert.ok(!R.includes("Kids")&&!R.includes("Family"),String(R));
  assert.ok(!f("Silent Reading Society","Enjoy some silent reading at D.H. Hill Jr. Library.",[],"North Carolina State University").includes("Kids"));
  assert.ok(!f("Author Talk","Author James Kimmel, Jr. discusses his book.",["All Adults","Older Adults","Free"],"Boston Public Library",12,99).includes("Kids"));
  assert.ok(!f("The Arabian Nights: Volume 1","We conclude our series Beyond Aladdin: The Thousand and One Nights on Film with Portuguese filmmaker Miguel Gomes.",["Films"],"Smithsonian").includes("Kids"));
  assert.ok(f("Sunday Cinema","Come watch Hoppers! ©Disney Pixar. Rated PG.",["Film","Free"],"Palm Beach County Library").includes("Kids"));
  assert.ok(f("Junior Ranger Day","Kids earn a badge.",[],"Everglades National Park").includes("Kids"));
});
test("an all-ages program starting at age 5 stays Kids even with an Adults tag; '(PG)' marks a family film", () => {
  assert.ok(facetsFor({title:"Chess Club",source:"Broward County Library",desc:"The entire family is invited.",tags:["Tweens","Teens","New Adults","Families","Adults","Games"],ageMin:5,ageMax:99} as any).includes("Kids"));
  assert.ok(facetsFor({title:"Compost & Movie Night",source:"City of Deerfield Beach · Instagram",desc:"Catch a movie under the stars featuring The Wild Robot (PG)!",tags:["Outdoor"]} as any).includes("Kids"));
});
test("big family outings (festival, parade, holiday celebration) are Kids too; adult or business fairs aren't", () => {
  const f=(title:string,desc="",source="City of Fort Lauderdale")=>facetsFor({title,desc,tags:[],source} as any);
  assert.ok(f("Day of the Dead Celebration","Second annual downtown celebration").includes("Kids"));
  assert.ok(f("Plantation Fall Festival","Rides and food").includes("Kids"));
  assert.ok(f("Holiday Parade","Floats and bands").includes("Kids"));
  assert.ok(!f("Job Fair","Meet employers").includes("Kids"));
  assert.ok(!f("Craft Beer Festival","Tastings from 30 breweries. 21+").includes("Kids"));
  assert.ok(!f("Wine & Food Festival","Tastings").includes("Kids"));
  assert.ok(!f("Health Fair","Free screenings").includes("Kids"));
});
test("a community festival in public with no price is Free; one with tickets, $ or wristbands isn't", () => {
  const f=(title:string,desc:string,source="Weston Town Center · Instagram",tags:string[]=[])=>facetsFor({title,desc,tags,source} as any);
  assert.ok(f("Weston Dog Fest","Dog show and adoption event featuring a costume contest, vendor market, face painting, crafts for kids, bounce house, and live music.").includes("Free"));
  assert.ok(!f("Fall Festival","Rides wristbands $25, food and games for the whole family.").includes("Free"));
  assert.ok(!f("Winter Wonderland Festival","Tickets on sale now! Snow slides and crafts for kids.").includes("Free"));
  assert.ok(!f("Kids Festival","Face painting and games.","Eventbrite").includes("Free"));
});

test("civic drop-off/service events aren't Family/Kids, even with a festive word", () => {
  const f=(title:string,tags:string[]= ["Family","Free","Local"])=>facetsFor({title,source:"City of Tamarac · Instagram",desc:"",tags,venue:"Public Services Complex"} as any);
  for(const title of ["Christmas Tree Recycling","Household Hazardous Waste Drop-Off","Document Shredding Event","Bulk Trash Pickup","E-Waste Collection Day","Food Distribution"]){
    const facets=f(title);
    assert.ok(!facets.includes("Family"),`${title}: ${facets}`);
    assert.ok(!facets.includes("Kids"),`${title}: ${facets}`);
    assert.ok(facets.includes("Free"),`${title}: ${facets}`);
  }
  // A tree LIGHTING is a celebration, not a drop-off: still Family/Kids.
  assert.ok(f("Holiday Tree Lighting",[]).includes("Kids"));
  assert.ok(f("Christmas Tree Lighting",[]).includes("Family"));
  // A title that names its audience keeps it.
  assert.ok(facetsFor({title:"Family Recycling Day",source:"City of Tamarac · Instagram",desc:"",tags:["Family"],venue:"Public Services Complex"} as any).includes("Family"));
  assert.ok(facetsFor({title:"Kids Recycling Workshop",source:"City of Tamarac · Instagram",desc:"",tags:["Family","Kids"],venue:"Public Services Complex"} as any).includes("Kids"));
});

test("a stage production at a performing-arts center isn't Family/Kids", () => {
  const dbh=facetsFor({title:"Death Becomes Her",source:"Broward Center for the Performing Arts · Instagram",desc:"Drop-dead fabulous musical. This is the final chance to see this production.",tags:["Family","Local","Free","Indoor"],venue:"Broward Center for the Performing Arts",isFree:true,freeAssumed:true} as any);
  assert.ok(!dbh.includes("Family"),String(dbh));
  assert.ok(!dbh.includes("Kids"),String(dbh));
  assert.ok(dbh.includes("Free"),String(dbh));
  // A family musical whose write-up says so keeps Family.
  assert.ok(facetsFor({title:"The Lion King",source:"Broward Center for the Performing Arts · Instagram",desc:"The whole family will love this musical.",tags:["Family"],venue:"Broward Center for the Performing Arts"} as any).includes("Family"));
});
