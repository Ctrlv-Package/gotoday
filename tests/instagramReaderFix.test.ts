import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {settingFor,facetsFor,communityMarketFree,resolveCost,costLabel} from "../lib/facets";
import {pictureForEvent,townFromAddress,applyDetailsToRecord,needsVenueLookup,publishGateFlags} from "../lib/sources/instagram";
import {discoveryRejection,normalize} from "../lib/ingestion/utils";
import {mergeCost} from "../lib/copies";
import {mergeCopy} from "../app/api/events/route";
import {stockPicture,pickLibraryPhoto} from "../lib/stockPhotos";
import {db} from "../lib/db";
import {ES,RU} from "../lib/i18n-dict";
import type {EventRecord} from "../lib/ingestion/types";

// The permanent Instagram-reader fix (Pedro, Dec 20, 2026): the reader's defaults invented
// facts — a Reel's frame never stored, "Weston Town Center" read as Indoor, unknown cost
// shown as Paid, a missing time shown as "All day", a round-up's home city stamped on a
// Pompano Beach brunch. Every rule below is general: no fixture names a fix for one event.

// The two real cases: Galuppis Santa brunch (db-9292370) and Yuletide Carolers (db-9342017).
const GALUPPIS_TITLE="Santa's Christmas Pajama Brunch";
const CAROLERS_TITLE="Yuletide Carolers";
const carolersDesc="The Yuletide Carolers are coming! Catch their special holiday performance this Sunday, December 20, from 6:30–8:30 PM at the Holiday Artisan Market!";
const carolers={title:CAROLERS_TITLE,desc:carolersDesc,venue:"Weston Town Center",source:"Weston Town Center · Instagram"};
const galuppisRecord=(over:Partial<EventRecord>={}):EventRecord=>({id:"tdk-santas-christmas-pajama-brunch-2026-12-20",title:GALUPPIS_TITLE,city:"",venue:"To Do with Kids Broward",date:"2026-12-20",time:"",url:"https://www.instagram.com/p/DgbKlD5ScWW",category:"Family",genre:"Venue Event",desc:"Posted by @todowithkidsbroward.",tags:["Family","Local"],emoji:"🎉",source:"To Do with Kids Broward · Instagram",...over});
const post=(over:any):any=>({id:"p1",caption:"",media_type:"IMAGE",media_url:"https://cdn.example.com/photo.jpg",permalink:"https://www.instagram.com/p/x/",timestamp:"2026-12-20T12:00:00Z",...over});
const noFlyer=()=>undefined;

// ---- F1: Reel frame + coverShowsEvent guard ----

test("pictureForEvent: a VIDEO whose frame shows the event stores the thumbnail, not borrowed",()=>{
 const r=pictureForEvent({post:post({media_type:"VIDEO",thumbnail_url:"https://cdn.example.com/thumb.jpg"}),coverShowsEvent:true},{eventsInPost:1,slideEvents:0,isRoundupAccount:false,flyerFor:noFlyer});
 assert.deepEqual(r,{url:"https://cdn.example.com/thumb.jpg",borrowed:false});
});

test("pictureForEvent: a VIDEO whose frame does not show the event gets no picture",()=>{
 for(const cover of [false,undefined]){
  const r=pictureForEvent({post:post({media_type:"VIDEO",thumbnail_url:"https://cdn.example.com/thumb.jpg"}),coverShowsEvent:cover},{eventsInPost:1,slideEvents:0,isRoundupAccount:false,flyerFor:noFlyer});
  assert.deepEqual(r,{url:undefined,borrowed:false});
 }
});

test("pictureForEvent: a borrowed flyer still wins over the frame, and stays marked borrowed",()=>{
 const r=pictureForEvent({post:post({media_type:"VIDEO",thumbnail_url:"https://cdn.example.com/thumb.jpg"}),coverShowsEvent:true},{eventsInPost:1,slideEvents:0,isRoundupAccount:false,flyerFor:()=>"https://cdn.example.com/flyer.jpg"});
 assert.deepEqual(r,{url:"https://cdn.example.com/flyer.jpg",borrowed:true});
});

test("pictureForEvent: the round-up `many` rule keeps — one cover is never stamped on many events",()=>{
 const r=pictureForEvent({post:post({media_type:"VIDEO",thumbnail_url:"https://cdn.example.com/thumb.jpg"}),coverShowsEvent:true},{eventsInPost:2,slideEvents:0,isRoundupAccount:true,flyerFor:noFlyer});
 assert.deepEqual(r,{url:undefined,borrowed:false});
 const r2=pictureForEvent({post:post({media_type:"VIDEO",thumbnail_url:"https://cdn.example.com/thumb.jpg"}),coverShowsEvent:true},{eventsInPost:3,slideEvents:0,isRoundupAccount:false,flyerFor:noFlyer});
 assert.deepEqual(r2,{url:undefined,borrowed:false});
});

test("pictureForEvent: an event's own carousel slide wins; a cancellation notice never does",()=>{
 const p=post({media_type:"CAROUSEL_ALBUM",children:{data:[{media_url:"https://cdn.example.com/s1.jpg",media_type:"IMAGE"},{media_url:"https://cdn.example.com/s2.jpg",media_type:"IMAGE"}]}});
 assert.deepEqual(pictureForEvent({post:p,slide:2},{eventsInPost:1,slideEvents:1,isRoundupAccount:false,flyerFor:noFlyer}),{url:"https://cdn.example.com/s2.jpg",borrowed:false});
 const cancelled=post({caption:"CANCELED this Sunday — see you Nov 8"});
 assert.deepEqual(pictureForEvent({post:cancelled},{eventsInPost:1,slideEvents:0,isRoundupAccount:false,flyerFor:noFlyer}),{url:undefined,borrowed:false});
});

test("pictureForEvent: a single photo keeps its own picture; many photos in one post get none",()=>{
 assert.deepEqual(pictureForEvent({post:post({})},{eventsInPost:1,slideEvents:0,isRoundupAccount:false,flyerFor:noFlyer}),{url:"https://cdn.example.com/photo.jpg",borrowed:false});
 assert.deepEqual(pictureForEvent({post:post({})},{eventsInPost:3,slideEvents:0,isRoundupAccount:false,flyerFor:noFlyer}),{url:undefined,borrowed:false});
});

// ---- F2: setting — town center / market ----

test("settingFor: the Yuletide Carolers are Outdoor — the market in the description says so",()=>{
 assert.equal(settingFor(carolers),"Outdoor");
});

test("settingFor: a town-center / shopping-center venue is Outdoor, not Indoor",()=>{
 assert.equal(settingFor({title:"Holiday Artisan Market",venue:"Weston Town Center"}),"Outdoor");
 assert.equal(settingFor({title:"Photos with Santa",venue:"The Falls Shopping Center"}),"Outdoor");
 assert.equal(settingFor({title:"Photos with Santa",venue:"Pembroke Lakes Outlet Center"}),"Outdoor");
});

test("settingFor: a community-center venue with a market in the description stays Indoor",()=>{
 assert.equal(settingFor({title:CAROLERS_TITLE,venue:"Weston Community Center",desc:carolersDesc}),"Indoor");
 assert.equal(settingFor({title:"Yoga Class",venue:"Weston Community Center"}),"Indoor");
});

// ---- F3: cost — community market, resolveCost, assumed vs verified Free ----

test("communityMarketFree: the Carolers are Free — a town-center market, no price, no tickets",()=>{
 assert.equal(communityMarketFree(carolers),true);
 assert.ok(facetsFor(carolers).includes("Free"));
});

test("communityMarketFree: a priced or ticketed show at the same venue is not Free",()=>{
 assert.equal(communityMarketFree({title:"Holiday Gala",venue:"Weston Town Center",desc:"Tickets $25"}),false);
 assert.equal(communityMarketFree({title:"Santa Brunch",venue:"Weston Town Center",desc:"Adults $39.99, kids $19.99"}),false);
});

test("resolveCost: a stated price is Paid",()=>{
 assert.deepEqual(resolveCost({title:GALUPPIS_TITLE,priceText:"$39.99 adults, $19.99 children",tags:["Paid"]}),{isFree:false,freeAssumed:false});
});

test("resolveCost: a community market is verified Free — no warning",()=>{
 assert.deepEqual(resolveCost(carolers),{isFree:true,freeAssumed:false});
});

test("resolveCost: a reader-stated free is verified Free — no warning",()=>{
 assert.deepEqual(resolveCost({title:"Paws with Claus",desc:"Free holiday event.",tags:["Free"],isFree:true}),{isFree:true,freeAssumed:false});
});

test("resolveCost: nothing found anywhere is assumed Free — Free with the warning flag",()=>{
 assert.deepEqual(resolveCost({title:"Neighborhood Chess Club",desc:"Weekly chess at the community hall.",venue:"Community Hall",source:"Chess Club · Instagram"}),{isFree:true,freeAssumed:true});
});

test("costLabel: an assumed-Free event still overlays Free, so the Free filter finds it",()=>{
 assert.equal(costLabel(true,["Free"] as any),"Free");
 assert.equal(costLabel(false,["Paid"] as any),"Paid");
});

// ---- F6: enrichment — applyDetailsToRecord (Galuppis + Carolers fixtures) ----

test("applyDetailsToRecord: Galuppis — the venue page supplies time, price, town and address",()=>{
 const e=galuppisRecord();
 applyDetailsToRecord(e,{summary:"Join Santa for a pajama brunch with a holiday buffet, crafts and photos. Doors open at 9:30 AM.",start:"10:00",end:"13:30",place:"Galuppi's",address:"1103 N Federal Hwy, Pompano Beach, FL 33062",price:"$39.99 adults, $19.99 children",url:"https://galuppis.com/kids-event/santas-x-mas-pajama-brunch"},"To Do with Kids Broward");
 assert.equal(e.time,"10:00:00");
 assert.equal(e.endTime,"13:30:00");
 assert.equal(e.priceText,"$39.99 adults, $19.99 children");
 assert.equal(e.isFree,false);
 assert.ok((e.tags||[]).includes("Paid"));
 assert.ok(!(e.tags||[]).includes("Free"));
 assert.equal(e.city,"Pompano Beach, FL");
 assert.equal(e.venue,"Galuppi's");
 assert.equal(e.address,"1103 N Federal Hwy, Pompano Beach, FL 33062");
 assert.equal(e.url,"https://galuppis.com/kids-event/santas-x-mas-pajama-brunch");
 // Enrichment found the price BEFORE the default fires: this is Paid, not assumed Free.
 assert.deepEqual(resolveCost(e),{isFree:false,freeAssumed:false});
});

test("applyDetailsToRecord: the Carolers — enrichment confirms free, time stays the Reel's",()=>{
 const e:EventRecord={id:"wtc-yuletide-carolers-2026-12-20",title:CAROLERS_TITLE,city:"Weston, FL",venue:"Weston Town Center",date:"2026-12-20",time:"18:30:00",endTime:"20:30:00",url:"https://www.instagram.com/p/DhBcZBCOdpS",category:"Family",genre:"Venue Event",desc:carolersDesc,tags:["Family","Local"],emoji:"🎉",source:"Weston Town Center · Instagram"};
 applyDetailsToRecord(e,{summary:"The Yuletide Carolers perform at the Holiday Artisan Market, filling the outdoor plaza.",free:true},"Weston Town Center");
 assert.equal(e.isFree,true);
 assert.ok((e.tags||[]).includes("Free"));
 assert.equal(e.time,"18:30:00");
 assert.deepEqual(resolveCost(e),{isFree:true,freeAssumed:false});
});

test("applyDetailsToRecord: a stated price beats a free flag",()=>{
 const e=galuppisRecord({time:"10:00:00"});
 applyDetailsToRecord(e,{price:"$10",free:true},"To Do with Kids Broward");
 assert.equal(e.isFree,false);
 assert.equal(e.priceText,"$10");
});

test("townFromAddress: a street address names its town",()=>{
 assert.equal(townFromAddress("1103 N Federal Hwy, Pompano Beach, FL 33062"),"Pompano Beach, FL");
 assert.equal(townFromAddress("1675 Market St, Weston, FL 33326"),"Weston, FL");
 assert.equal(townFromAddress("123 Main St"),undefined);
 assert.equal(townFromAddress(undefined),undefined);
});

test("needsVenueLookup: missing time or place goes first, then thin summaries",()=>{
 assert.equal(needsVenueLookup(galuppisRecord(),true,"To Do with Kids Broward"),true);
 assert.equal(needsVenueLookup(galuppisRecord({time:"10:00:00"}),true,"To Do with Kids Broward"),true);
 assert.equal(needsVenueLookup(galuppisRecord({time:"10:00:00",city:"Pompano Beach, FL",venue:"Galuppi's",desc:"Join Santa for a pajama brunch at Galuppi's with a full holiday buffet, crafts for the kids, and photos with Santa himself."}),true,"To Do with Kids Broward"),false);
 assert.equal(needsVenueLookup(galuppisRecord({time:"10:00:00",city:"Pompano Beach, FL",venue:"Galuppi's"}),true,"To Do with Kids Broward"),true);
});

// ---- F4 (corrected): publish gate — no time/place after enrichment means not published ----

test("publishGateFlags: no time is unknown unless the source said all-day",()=>{
 assert.deepEqual(publishGateFlags(galuppisRecord({time:"",city:"Pompano Beach, FL",venue:"Galuppi's"}),{isRoundupAccount:true,accountVenue:"To Do with Kids Broward"}),{timeUnknown:true,placeUnknown:undefined});
 assert.deepEqual(publishGateFlags(galuppisRecord({time:"",allDay:true,city:"Pompano Beach, FL",venue:"Galuppi's"}),{isRoundupAccount:true,accountVenue:"To Do with Kids Broward"}),{timeUnknown:undefined,placeUnknown:undefined});
});

test("publishGateFlags: a round-up account's own name is not the event's place",()=>{
 assert.deepEqual(publishGateFlags(galuppisRecord({time:"10:00:00"}),{isRoundupAccount:true,accountVenue:"To Do with Kids Broward"}),{timeUnknown:undefined,placeUnknown:true});
 assert.deepEqual(publishGateFlags(galuppisRecord({time:"10:00:00",venue:"Galuppi's"}),{isRoundupAccount:true,accountVenue:"To Do with Kids Broward"}),{timeUnknown:undefined,placeUnknown:undefined});
 assert.deepEqual(publishGateFlags(galuppisRecord({time:"10:00:00",city:"Pompano Beach, FL"}),{isRoundupAccount:true,accountVenue:"To Do with Kids Broward"}),{timeUnknown:undefined,placeUnknown:undefined});
 const org:EventRecord={id:"wtc-x",title:"Holiday Market",city:"Weston, FL",venue:"Weston Town Center",date:"2026-12-20",time:"16:00:00",url:"",category:"Local",genre:"Venue Event",desc:"",tags:[],emoji:"📍",source:"Weston Town Center · Instagram"};
 assert.deepEqual(publishGateFlags(org,{isRoundupAccount:false,accountVenue:"Weston Town Center"}),{timeUnknown:undefined,placeUnknown:undefined});
});

test("discoveryRejection: missing time/place after enrichment is rejected with a reason, not published",()=>{
 assert.equal(discoveryRejection(galuppisRecord({timeUnknown:true})),"missing-time");
 assert.equal(discoveryRejection(galuppisRecord({placeUnknown:true})),"missing-place");
 assert.equal(discoveryRejection(galuppisRecord({timeUnknown:true,placeUnknown:true})),"missing-time");
 // A legacy record carries no flags, so it is not hidden at read time.
 assert.equal(discoveryRejection(galuppisRecord({time:"10:00:00",city:"Pompano Beach, FL",venue:"Galuppi's"})),null);
});

// ---- F7: copy-merge — freeAssumed through mergeCost / mergeCopy ----

test("mergeCost: verified Free carries no warning; assumed Free does",()=>{
 assert.deepEqual(mergeCost({isFree:true,title:"Free Concert in the Park",desc:"Free admission",tags:["Free"]},[]),{isFree:true,priceText:undefined});
 assert.deepEqual(mergeCost({isFree:true,freeAssumed:true,title:"Yoga in the Park",desc:"",tags:[]},[]),{isFree:true,priceText:undefined,freeAssumed:true});
});

test("mergeCost: an assumed Free plus a verified Free, or a priced copy, loses the warning",()=>{
 assert.deepEqual(mergeCost({isFree:true,freeAssumed:true,title:"Yoga in the Park",desc:"",tags:[]},[{isFree:true,title:"Yoga in the Park",desc:"Free",tags:["Free"]}]),{isFree:true,priceText:undefined});
 assert.deepEqual(mergeCost({isFree:true,freeAssumed:true,title:"Yoga in the Park",desc:"",tags:[]},[{isFree:false,priceText:"$10",title:"Yoga in the Park",desc:""}]),{isFree:false,priceText:"$10"});
});

const copyBase=(over:any)=>({title:CAROLERS_TITLE,desc:"",facets:[],tags:[],paid:false,isFree:false,statedCost:null,priceText:undefined,venue:"Weston Town Center",source:"Weston Town Center · Instagram",image:"",time:"",live:false,over:false,_places:[],_likes:0,_series:[],_pics:[],ageMin:null,ageMax:null,labels:[],...over});

test("mergeCopy: assumed Free plus a priced copy is Paid with no warning flag",()=>{
 const m=mergeCopy(copyBase({isFree:true,freeAssumed:true,facets:["Free"]}),copyBase({isFree:false,paid:true,statedCost:"paid",priceText:"$39.99"}));
 assert.equal(m.isFree,false);
 assert.equal(m.paid,true);
 assert.equal(m.freeAssumed,undefined);
});

test("mergeCopy: assumed Free plus a verified Free is Free with no warning flag",()=>{
 const m=mergeCopy(copyBase({isFree:true,freeAssumed:true,facets:["Free"]}),copyBase({isFree:true,facets:["Free"]}));
 assert.equal(m.isFree,true);
 assert.equal(m.freeAssumed,undefined);
});

test("mergeCopy: two assumed-Free copies stay assumed Free",()=>{
 const m=mergeCopy(copyBase({isFree:true,freeAssumed:true,facets:["Free"]}),copyBase({isFree:true,freeAssumed:true,facets:["Free"]}));
 assert.equal(m.isFree,true);
 assert.equal(m.freeAssumed,true);
});

test("mergeCopy: a copy without a time takes the time another copy states",()=>{
 const m=mergeCopy(copyBase({time:""}),copyBase({time:"18:30:00"}));
 assert.equal(m.time,"18:30:00");
});

// ---- normalize: the assumed-Free invariant ----

test("normalize: a venue admission price flips an assumed-Free listing to Paid and clears the flag",()=>{
 const out=normalize({id:"x",title:"Flamingo Pond Viewing",city:"Davie, FL",venue:"Flamingo Gardens",date:"2026-12-20",time:"10:00:00",url:"",category:"Family",genre:"Venue Event",desc:"Come see the flamingos.",tags:["Family","Free"],emoji:"🎉",source:"Flamingo Gardens · Instagram",isFree:true,freeAssumed:true});
 assert.equal(out.isFree,false);
 assert.equal(out.freeAssumed,false);
 assert.ok(/\$24/.test(out.priceText||""));
 assert.ok((out.tags||[]).includes("Paid"));
 assert.ok(!(out.tags||[]).includes("Free"));
});

// ---- F8: one photo per event — card and detail resolve the same library photo ----

const mockRows=[
 {topic:"kidschristmas",photo_id:1,image:"/img/kc1"},
 {topic:"kidschristmas",photo_id:2,image:"/img/kc2"},
 {topic:"christmas",photo_id:3,image:"/img/c1"},
 {topic:"christmas",photo_id:4,image:"/img/c2"},
 {topic:"community",photo_id:5,image:"/img/com1"},
 {topic:"community",photo_id:6,image:"/img/com2"},
 {topic:"community",photo_id:7,image:"/img/com3"},
 {topic:"festival",photo_id:8,image:"/img/f1"},
 {topic:"festival",photo_id:9,image:"/img/f2"},
 {topic:"concert",photo_id:10,image:"/img/con1"},
 {topic:"concert",photo_id:11,image:"/img/con2"},
 {topic:"nature",photo_id:12,image:"/img/n1"},
 {topic:"nature",photo_id:13,image:"/img/n2"},
];
const mockLibrary=()=>{
 const orig=(db as any).query;
 (db as any).query=async(sql:string)=>{
  if(typeof sql==="string"&&sql.includes("from stock_photos"))return{rows:mockRows};
  return{rows:[]};
 };
 return()=>{(db as any).query=orig};
};

test("photo: the Galuppis card and its detail page resolve the same library photo",async()=>{
 const restore=mockLibrary();
 try{
  // The feed route passes the whole card row; the detail page passes its own listing's fields.
  // Both carry the same title and venue — the pick is a function of the event, not the route.
  const routeInput={title:GALUPPIS_TITLE,desc:"Santa's Christmas Pajama Brunch at Galuppi's — pancakes, crafts and photos with Santa.",category:"Family",tags:["Family","Kids","Local"],ageMax:null,source:"To Do with Kids Broward · Instagram",venue:"Galuppi's"};
  const detailInput={title:GALUPPIS_TITLE,desc:"Santa's Christmas Pajama Brunch at Galuppi's — pancakes, crafts and photos with Santa.",category:"Family",tags:["Family","Kids","Local"],ageMax:null,source:"To Do with Kids Broward · Instagram",venue:"Galuppi's"};
  const card=await stockPicture(routeInput);
  const page=await stockPicture(detailInput);
  assert.ok(card,"Galuppis needs a library photo");
  assert.equal(page,card);
  // Page order must not matter: picking another event's photo first changes nothing.
  await stockPicture({title:"POW in The Park: Our Town",desc:"",tags:["Family","Local"],source:"POW in The Park · Instagram"});
  assert.equal(await stockPicture(routeInput),card);
  assert.equal(await stockPicture(routeInput),await stockPicture(detailInput));
 }finally{restore()}
});

test("photo: the POW card and its detail page resolve the same library photo",async()=>{
 const restore=mockLibrary();
 try{
  const routeInput={title:"POW in The Park: Our Town",desc:"POW in The Park: Our Town — a community celebration in the park.",category:"Local",tags:["Family","Local"],ageMax:null,source:"POW in The Park · Instagram",venue:undefined};
  const detailInput={title:"POW in The Park: Our Town",desc:"POW in The Park: Our Town — a community celebration in the park.",category:"Local",tags:["Family","Local"],ageMax:null,source:"POW in The Park · Instagram",venue:undefined};
  const card=await stockPicture(routeInput);
  const page=await stockPicture(detailInput);
  assert.ok(card,"POW needs a library photo");
  assert.equal(page,card);
 }finally{restore()}
});

test("photo: the same title at a different venue seeds a different photo (de-dup by construction)",()=>{
 const by=new Map([["christmas",["/img/c1","/img/c2","/img/c3","/img/c4","/img/c5","/img/c6"]]]);
 const base=pickLibraryPhoto("christmas","Santa Brunch\nGaluppi's",undefined,by);
 let other="";
 for(let i=1;i<=50;i++){const v=`Venue ${i}`;if(pickLibraryPhoto("christmas",`Santa Brunch\n${v}`,undefined,by)!==base){other=v;break}}
 assert.ok(other,"no venue seeded a different photo — the seed is not spreading");
 assert.notEqual(pickLibraryPhoto("christmas",`Santa Brunch\n${other}`,undefined,by),base);
 // …and the same title at the same venue is one recurring event: one photo on every date.
 assert.equal(pickLibraryPhoto("christmas","Santa Brunch\nGaluppi's",undefined,by),base);
});

test("photo: the feed route no longer re-picks per page, and the detail page avoids only its own picture",()=>{
 const route=readFileSync("app/api/events/route.ts","utf8");
 assert.ok(!route.includes("usedStock"),"the route must not keep a page's used-photo set");
 assert.ok(!route.includes("sharedPhotoCards"),"the route must not re-pick a shared photo per page");
 const copies=readFileSync("lib/copies.ts","utf8");
 assert.ok(copies.includes("new Set([out.image])"),"the detail backup avoids only the event's own picture");
});

// ---- Warning surfaces: gated on assumed Free, never on verified Free ----

test("warning: the detail page shows it only for assumed Free, and the card hints it the same way",()=>{
 const detail=readFileSync("app/events/[id]/page.tsx","utf8");
 assert.ok(detail.includes('e.freeAssumed&&e.isFree'),"detail callout must be gated on freeAssumed");
 assert.ok(detail.includes('"Marked as free"'),"detail callout must carry the warning heading");
 assert.ok(detail.includes('"No price information was found. Please confirm with the organizer."'),"detail callout must carry the warning text");
 const card=readFileSync("app/components/EventCard.tsx","utf8");
 assert.ok(card.includes('e.freeAssumed&&e.isFree'),"card hint must be gated on freeAssumed");
 assert.ok(card.includes('"Free — price not confirmed"'),"card hint must carry the warning text");
 // The gate itself: verified Free (no flag) never shows it; assumed Free always does.
 const shows=(e:{isFree?:boolean;freeAssumed?:boolean})=>!!(e.freeAssumed&&e.isFree);
 assert.equal(shows({isFree:true}),false);
 assert.equal(shows({isFree:true,freeAssumed:false}),false);
 assert.equal(shows({isFree:true,freeAssumed:true}),true);
 assert.equal(shows({isFree:false,freeAssumed:true}),false);
});

test("warning: the three strings exist in Spanish and Russian",()=>{
 assert.equal(ES["Free — price not confirmed"],"Gratis — precio sin confirmar");
 assert.equal(RU["Free — price not confirmed"],"Бесплатно — цена не подтверждена");
 assert.equal(ES["Marked as free"],"Marcado como gratis");
 assert.equal(RU["Marked as free"],"Отмечено как бесплатное");
 assert.equal(ES["No price information was found. Please confirm with the organizer."],"No se encontró información sobre el precio. Confirme con el organizador.");
 assert.equal(RU["No price information was found. Please confirm with the organizer."],"Информация о цене не найдена. Уточните у организатора.");
});

// ---- F9: a list on the flyer is content — it must reach the event text ----
// (Advent Calendar Food Drive, Dec 2026: the flyer listed one food item per day for all
// of December and the listing showed none of them — the reader summarized the list away.)

const ADVENT_ITEMS=["box of cereal","peanut butter","stuffing mix","boxed potatoes","macaroni and cheese","canned fruit","canned tomatoes","canned tuna","dessert mix","jar of applesauce","canned sweet potatoes","cranberry sauce","canned beans","box of crackers","package of rice","package of oatmeal","package pasta","spaghetti sauce","chicken noodle soup","tomato soup","can corn","can mixed vegetables","can carrots","can green beans"];
const adventList=ADVENT_ITEMS.map((it,i)=>`December ${i+1} – ${it}`).join("; ");
const adventSummary=`Bring your Advent calendar food box back to church on Christmas Eve so the accumulated food items can be donated to a local food bank. Each day in December leading up to this, participants added a specified food item to their box. ${adventList}`;

test("prompt: the Instagram reader transcribes an itemized list into summary",()=>{
 const src=readFileSync("lib/sources/instagram.ts","utf8");
 // Both prompts carry the rule (Instagram posts and user-uploaded flyers).
 assert.equal(src.split("A list on the flyer is content, not decoration").length-1,2);
 // The Instagram prompt names the case that found the gap; the summary rule points at it.
 assert.ok(src.includes("Advent Calendar Food Drive, Dec 2026: the flyer listed all 24 days and the listing showed none of them."));
 assert.ok(src.includes('the list rides along in "summary" after the prose'));
 // The schedule rule this sits next to is untouched.
 assert.ok(src.includes("ONE event with a schedule"));
 assert.ok(src.includes("Do NOT split its parts into separate events"));
 // The reading cache is bumped, so old readings without the list are read again.
 assert.ok(src.includes(":v8"),"the reading version must bump when the reading logic changes");
});

test("prompt: the web look-up carries the same list rule",()=>{
 const src=readFileSync("lib/sources/eventDetails.ts","utf8");
 assert.ok(src.includes("transcribed verbatim in compact"));
 assert.ok(src.includes("never summarize it away"));
});

test("applyDetailsToRecord: a full 24-item Advent list survives intact into desc",()=>{
 const e=galuppisRecord();
 applyDetailsToRecord(e,{summary:adventSummary},"To Do with Kids Broward");
 assert.equal(e.desc,adventSummary);
 for(const it of ADVENT_ITEMS)assert.ok(e.desc!.includes(it),`desc lost ${it}`);
 assert.ok(e.desc!.length>900);
});

test("applyDetailsToRecord: a 31-day list is not cut mid-item by the old 1000-char cap",()=>{
 const extra=["can peas","jar of peanut butter","box of pancake mix","can black beans","bag of pasta","can peaches","box of tea"];
 const items=[...ADVENT_ITEMS,...extra];
 const summary=`Bring your Advent calendar food box back to church on Christmas Eve so the accumulated food items can be donated to a local food bank. ${items.map((it,i)=>`December ${i+1} – ${it}`).join("; ")}`;
 assert.ok(summary.length>1000,"fixture must exceed the old cap or it proves nothing");
 const e=galuppisRecord();
 applyDetailsToRecord(e,{summary},"To Do with Kids Broward");
 assert.equal(e.desc,summary);
 for(const it of items)assert.ok(e.desc!.includes(it),`desc lost ${it}`);
});
