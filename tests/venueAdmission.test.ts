import {test} from "node:test";
import assert from "node:assert/strict";
import {admissionForVenue,venueAdmissionPrice,venueIsPaid,applyTicketedVenue} from "../lib/venueAdmission";

// Broward Center for the Performing Arts, Dec 27 2026: every performance is
// ticketed ("Everyone attending must have a ticket", browardcenter.org), but
// the price varies by show and seat, so the entry is {paid:true} with no
// priceText — Paid with no number beats a guessed number.
const DBH_IG={venue:"Broward Center for the Performing Arts",title:"Death Becomes Her",desc:"Drop-dead fabulous musical. This is the final chance to see this production.",priceText:undefined,tags:["Family","Local","Free","Indoor"],isFree:true,freeAssumed:true};

test("Broward Center entries exist for both stored venue-name forms",()=>{
 assert.deepEqual(admissionForVenue("Broward Center for the Performing Arts"),{paid:true,verified:"2026-12-27",source:"browardcenter.org/events/detail/death-becomes-her + Ticketmaster listing (Paid)"});
 assert.deepEqual(admissionForVenue("Au-Rene Theater at the Broward Center"),{paid:true,verified:"2026-12-27",source:"browardcenter.org/events/detail/death-becomes-her + Ticketmaster listing (Paid)"});
 assert.deepEqual(admissionForVenue("Au-Rene Theater"),{paid:true,verified:"2026-12-27",source:"browardcenter.org/events/detail/death-becomes-her + Ticketmaster listing (Paid)"});
 assert.equal(admissionForVenue("Parker Playhouse"),null);
});

test("a paid-only entry gives no priceText but is paid at serve time",()=>{
 assert.equal(venueAdmissionPrice(DBH_IG as any),null);
 assert.equal(venueIsPaid(DBH_IG as any),true);
 const row={...DBH_IG};
 applyTicketedVenue(row as any);
 assert.equal(row.isFree,false);
 assert.equal(row.freeAssumed,undefined);
 assert.ok(!row.tags.some(t=>/^free$/i.test(t)));
 assert.ok(row.tags.includes("Paid"));
});

test("an explicit free admission at a ticketed venue still wins",()=>{
 assert.equal(venueIsPaid({venue:"Broward Center for the Performing Arts",title:"Free Community Day",desc:"Free admission for all.",priceText:undefined} as any),false);
 const row={venue:"Broward Center for the Performing Arts",title:"Free Community Day",desc:"Free admission for all.",priceText:undefined,tags:["Free"],isFree:true};
 applyTicketedVenue(row as any);
 assert.equal(row.isFree,true);
 assert.ok(!row.tags.includes("Paid"));
});

test("ingest flips a Broward Center row to Paid with no amount",async()=>{
 const {normalize}=await import("../lib/ingestion/utils");
 const e=normalize({id:"x",title:"Death Becomes Her",city:"Fort Lauderdale, FL",venue:"Broward Center for the Performing Arts",date:"2026-12-27",time:"13:00:00",url:"u",category:"Family",genre:"",desc:"Drop-dead fabulous musical.",tags:["Family","Local","Free","Indoor"],emoji:"",source:"Broward Center for the Performing Arts · Instagram",isFree:true,freeAssumed:true} as any);
 assert.equal(e.isFree,false);
 assert.equal(e.freeAssumed,false);
 assert.ok(e.tags.includes("Paid"));
 assert.ok(!e.tags.includes("Free"));
 assert.equal(e.priceText,undefined);
});
