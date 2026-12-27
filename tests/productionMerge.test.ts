import {test} from "node:test";
import assert from "node:assert/strict";
import {sameEvent} from "../lib/copies";
import {sameProduction,venuesCompatible,shareProductionEvidence,mergeCost} from "../lib/copies";
import {eventPageUrl} from "../lib/sources/instagram";

// Death Becomes Her, Sun Dec 27 2026: the Instagram matinee (1:00 PM, Broward
// Center for the Performing Arts) and the Ticketmaster evening show (6:30 PM,
// Au-Rene Theater at the Broward Center) are the same production, not one
// event — the performances stay separate, but the production's cost and ticket
// link are shared. The venue's own page (browardcenter.org) lists both
// showtimes on one page and says everyone must have a ticket.
const IG={title:"Death Becomes Her",venue:"Broward Center for the Performing Arts",city:"Fort Lauderdale, FL"};
const TM={title:"Death Becomes Her (Touring)",venue:"Au-Rene Theater at the Broward Center",city:"Fort Lauderdale, FL"};

test("sameEvent matches the touring title; sameProduction matches the production",()=>{
 assert.equal(sameEvent(IG.title,TM.title),true);
 assert.equal(sameProduction(IG,TM),true);
 assert.equal(sameProduction(IG,{...TM,city:"Miami, FL"}),false);
 assert.equal(sameProduction(IG,{...TM,venue:"Parker Playhouse"}),false);
 assert.equal(sameProduction(IG,{...TM,title:"Holiday Concert"}),false);
 // Two "Holiday Concert"s at different halls on the same day stay separate.
 assert.equal(sameProduction({title:"Holiday Concert",venue:"Broward Center for the Performing Arts",city:"Fort Lauderdale, FL"},{title:"Holiday Concert",venue:"Parker Playhouse",city:"Fort Lauderdale, FL"}),false);
});

test("venuesCompatible links the center to its Au-Rene Theater, and nothing else",()=>{
 assert.equal(venuesCompatible(IG.venue,TM.venue),true);
 assert.equal(venuesCompatible("Broward Center for the Performing Arts","Parker Playhouse"),false);
 assert.equal(venuesCompatible("Broward Center for the Performing Arts","Broward County Library"),false);
 assert.equal(venuesCompatible("Flamingo Gardens","Flamingo Gardens, Davie"),true);
 assert.equal(venuesCompatible(undefined,TM.venue),true);
});

test("mergeCost folds a paid performance into an assumed-Free one",()=>{
 const m=mergeCost({isFree:true,priceText:undefined,title:IG.title,desc:"",tags:["Family","Local","Free","Indoor"],freeAssumed:true},[{isFree:false,priceText:undefined,title:TM.title,desc:"",tags:["Arts & Theatre","Tickets","Paid","Indoor"]}]);
 assert.equal(m.isFree,false);
 assert.equal(m.freeAssumed,undefined);
 // An explicit "Free admission" on one performance still settles it free.
 const f=mergeCost({isFree:true,priceText:undefined,title:IG.title,desc:"",tags:["Family"],freeAssumed:true},[{isFree:true,priceText:"Free admission",title:TM.title,desc:"",tags:["Paid"]}]);
 assert.equal(f.isFree,true);
});

test("shareProductionEvidence shares cost and link between performances, and keeps them separate",()=>{
 const ig:any={...IG,date:"2026-12-27",time:"13:00:00",url:"https://www.instagram.com/reel/DBH123/",desc:"Drop-dead fabulous musical.",isFree:true,freeAssumed:true,tags:["Family","Local","Free","Indoor"],facets:["Family","Free","Indoor"]};
 const tm:any={...TM,date:"2026-12-27",time:"18:30:00",url:"https://www.ticketmaster.com/death-becomes-her-touring-tickets/event/123",desc:"",isFree:false,tags:["Arts & Theatre","Tickets","Paid","Indoor"],facets:["Arts & Theatre","Paid","Indoor"]};
 shareProductionEvidence([ig,tm]);
 assert.equal(ig.isFree,false);
 assert.equal(ig.paid,true);
 assert.equal(ig.freeAssumed,undefined);
 assert.ok(ig.facets.includes("Paid")&&!ig.facets.includes("Free"),String(ig.facets));
 assert.ok(ig.tags.includes("Paid")&&!ig.tags.includes("Free"),String(ig.tags));
 assert.equal(ig.url,tm.url);
 assert.equal(ig.time,"13:00:00");
 assert.equal(tm.isFree,false);
 assert.equal(tm.url,"https://www.ticketmaster.com/death-becomes-her-touring-tickets/event/123");
 // Same time: the card merge already handled it; nothing is shared twice.
 const a:any={...ig,time:"13:00:00",isFree:true,facets:["Family","Free","Indoor"]};
 const b:any={...tm,time:"13:00:00",url:"https://www.instagram.com/reel/other/"};
 shareProductionEvidence([a,b]);
 assert.equal(a.isFree,true);
});

test("eventPageUrl keeps a real event page and rejects a profile or homepage",()=>{
 assert.equal(eventPageUrl("https://www.browardcenter.org/events/detail/death-becomes-her"),"https://www.browardcenter.org/events/detail/death-becomes-her");
 assert.equal(eventPageUrl("https://www.ticketmaster.com/death-becomes-her-touring-tickets/event/123"),"https://www.ticketmaster.com/death-becomes-her-touring-tickets/event/123");
 assert.equal(eventPageUrl("https://bit.ly/3abc123"),"https://bit.ly/3abc123");
 assert.equal(eventPageUrl("https://www.instagram.com/browardcenter/"),undefined);
 assert.equal(eventPageUrl("https://www.instagram.com/reel/DBH123/"),undefined);
 assert.equal(eventPageUrl("https://www.browardcenter.org/"),undefined);
 assert.equal(eventPageUrl("https://www.browardcenter.org"),undefined);
 assert.equal(eventPageUrl("not a url"),undefined);
 assert.equal(eventPageUrl(undefined),undefined);
});
