import {test} from "node:test";
import assert from "node:assert/strict";
import {isCancellationNotice} from "../lib/ingestion/utils";

// Fix B: a listing that says the event is NOT happening is a cancellation notice,
// not an event — it must never be published. The case that caught it: Plantation
// Baptist Church, Wed Dec 23 2026, "No Mid-Week Services TONIGHT" / "There will be
// no mid-week services held this evening." (db-10260077), which the webpage reader
// missed and the feed published as a real event.

test("the live Plantation Baptist row is a cancellation notice",()=>{
 assert.equal(isCancellationNotice("No Mid-Week Services TONIGHT","There will be no mid-week services held this evening."),true);
});

test("skip: cancelled / canceled / postponed in the title",()=>{
 for(const t of ["Cancelled: Christmas Concert","Christmas Concert Canceled","Postponed","Winter Gala — Postponed","CANCELLED — Holiday Market"]){
  assert.equal(isCancellationNotice(t,"Join us for a wonderful evening."),true,t);
 }
});

test("skip: 'No <gathering> …' in the title",()=>{
 for(const t of ["No Classes Today","No Service Tonight","No School Tomorrow","No Mid-Week Services","No Worship This Evening"]){
  assert.equal(isCancellationNotice(t,"See you next week."),true,t);
 }
});

test("skip: 'no <gathering> … held/tonight' in the description",()=>{
 assert.equal(isCancellationNotice("Mid-Week Service","There will be no services tonight."),true);
 assert.equal(isCancellationNotice("Yoga Class","No classes will be held this week."),true);
 assert.equal(isCancellationNotice("Choir Practice","No practice this evening."),true);
});

test("skip: cancellation stated in the description",()=>{
 for(const d of [
  "The event has been cancelled due to weather.",
  "This event is postponed until further notice.",
  "The concert was cancelled.",
  "The gala will not be held this evening.",
  "The market is not being held today.",
  "We won't meet tonight.",
  "The game was called off.",
  "Cancelled: see you next year.",
 ]){
  assert.equal(isCancellationNotice("Some Real Event",d),true,d);
 }
});

test("skip: called off / rain out in the title",()=>{
 assert.equal(isCancellationNotice("Called Off: Saturday Soccer",""),true);
 assert.equal(isCancellationNotice("Rain Out — Saturday's Game",""),true);
});

test("publish: innocent 'no' in the title or description",()=>{
 for(const [t,d] of [
  ["Storytime","No registration required for this free event."],
  ["Noel Night Market","Holiday shopping under the lights."],
  ["Know Your Rights Workshop","Learn about tenant rights."],
  ["Noche de Gala","An evening of music and dancing."],
  ["Community Dinner","Free event, no cost to attend."],
  ["Noon Yoga in the Park","Bring a mat."],
  ["Outdoor Concert","No pets allowed at this event."],
  ["Canceling Cable TV 101","Learn how to cut the cord."],
 ] as [string,string][]){
  assert.equal(isCancellationNotice(t,d),false,`${t} / ${d}`);
 }
});

test("publish: a reschedule is still happening, on the new date",()=>{
 assert.equal(isCancellationNotice("Winter Gala","This event was postponed from last week to this Friday — join us then!"),false);
 assert.equal(isCancellationNotice("Winter Gala","Postponed to next Saturday, same time."),false);
});

test("publish: a moved meeting or a relocation is not a cancellation",()=>{
 assert.equal(isCancellationNotice("Book Club","We will not meet at the usual place — join us at the park instead."),false);
 assert.equal(isCancellationNotice("Summer Concert","The concert will not be held at the park; it moves indoors to the community center."),false);
});

test("publish: normal events",()=>{
 assert.equal(isCancellationNotice("Christmas Lights in the Acres","Drive through the lights, $10 per vehicle."),false);
 assert.equal(isCancellationNotice("Family Storytime","Stories and songs for kids."),false);
 assert.equal(isCancellationNotice("",""),false);
});
