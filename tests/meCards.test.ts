import {test} from "node:test";
import assert from "node:assert/strict";
import {savedRowToCard} from "../lib/me";
import {communityToCard} from "../lib/community";

// Step 1A: My GoToday renders the real search card. The card data for a saved row
// must match what search shows for the same event: same Free/Paid call, same facets,
// same time — so the mapping mirrors the search API's rule (app/api/events/route.ts).
const savedRow=(over:any={})=>({id:42,title:"Story Time",description:"",start_at:"2026-12-22T15:00:00.000Z",timezone:"America/New_York",city:"Weston, FL",venue:"Weston Branch Library",image_url:"/img/0123456789abcdef01234567",source:"Broward County Library",local_date:"2026-12-22",is_free:true,price_text:null,category:"Local",genre:"",tags:[],age_min:null,age_max:null,registration_text:null,...over});

test("savedRowToCard: a free library event is Free with its start time", () => {
 const c=savedRowToCard(savedRow());
 assert.equal(c.id,"db-42");
 assert.equal(c.date,"2026-12-22");
 assert.equal(c.time,"10:00:00");
 assert.equal(c.isFree,true);
 assert.ok(c.facets.includes("Free"));
});

test("savedRowToCard: a $ price makes it Paid", () => {
 const c=savedRowToCard(savedRow({title:"Winter Concert",is_free:false,price_text:"$25",source:"City of Weston"}));
 assert.equal(c.isFree,false);
 assert.ok(c.facets.includes("Paid"));
 assert.ok(!c.facets.includes("Free"));
});

test("savedRowToCard: a venue that charges admission overrides a missing price", () => {
 // Flamingo Gardens charges $24; a feed that never mentioned cost must not show Free.
 const c=savedRowToCard(savedRow({title:"Flamingo Pond Viewing",venue:"Flamingo Gardens",source:"City of Davie",is_free:true}));
 assert.equal(c.isFree,false);
 assert.ok(String(c.priceText).startsWith("$24"),String(c.priceText));
 assert.ok(c.facets.includes("Paid"));
});

test("savedRowToCard: an all-day event has no time, and a cancelled title is stripped", () => {
 const allDay=savedRowToCard(savedRow({start_at:"2026-12-22T05:00:00.000Z"}));
 assert.equal(allDay.time,"");
 const cancelled=savedRowToCard(savedRow({title:"CANCELED: Kids in Motion"}));
 assert.equal(cancelled.title,"Kids in Motion");
});

const community=(over:any={})=>({id:7,shareToken:"abc123",status:"live",title:"Liana's Birthday Party",description:"Pizza and cake!",date:"2027-01-09",startTime:"14:00",endTime:"16:00",allDay:false,venue:"Our house",address:"",city:"Weston, FL",visibility:"private",isFree:true,priceText:"",ageMin:null,ageMax:null,category:"Party",categories:["Party"],link:"",hostName:"",image:"",...over} as any);

test("communityToCard: a free private party is Free and links to its share page", () => {
 const c=communityToCard(community());
 assert.equal(c.url,"/e/abc123");
 assert.equal(c.time,"14:00");
 assert.equal(c.isFree,true);
 assert.ok(c.facets.includes("Free"));
});

test("communityToCard: a paid market is Paid", () => {
 const c=communityToCard(community({title:"Fall Artisan Market",visibility:"public",isFree:false,priceText:"$5",categories:["Market"],category:"Market"}));
 assert.equal(c.isFree,false);
 assert.ok(c.facets.includes("Paid"));
});
