import {test} from "node:test";
import assert from "node:assert/strict";
import {missingPublishFields,pageNamesEvent,publishDecision,isPublicAddress,rsvpDefaults,type CommunityInput,type Verification} from "../lib/community";
import {NO_REPEAT} from "../lib/repeat";

// Automatic verification for public community events (Jan 1, 2027): a submission that proves
// itself — complete details, an event link that loads and names the event or venue, and a
// photo — publishes at once instead of waiting for a human in the admin queue. These are the
// pure pieces of that gate; the fetch itself is guarded to public destinations and read with
// the same pageText the report re-check uses.
const input=(o:Partial<CommunityInput>={}):CommunityInput=>({title:"Christmas Wonderland",description:"A fair.",date:"2027-01-02",startTime:"16:00",endTime:"23:00",
 allDay:false,venue:"Tropical Park",address:"7900 SW 40th St",city:"Miami, FL",visibility:"public",isFree:false,priceText:"$12",ageMin:null,ageMax:null,
 category:"Family",categories:["Family"],link:"https://miamiwonderland.com/calendar-of-events/",hostName:"",image:"/img/0123456789abcdef01234567",
 repeat:NO_REPEAT,rsvp:rsvpDefaults("public"),...o});
const ver=(o:Partial<Verification>={}):Verification=>({ok:true,fields:true,source:true,photo:true,failures:[],...o});

test("a complete listing has no missing publish fields",()=>{
 assert.deepEqual(missingPublishFields(input()),[]);
});

test("each missing publish field is named",()=>{
 assert.deepEqual(missingPublishFields(input({title:"Ab"})),["a title"]);
 assert.deepEqual(missingPublishFields(input({date:"Jan 2"})),["a date"]);
 assert.deepEqual(missingPublishFields(input({startTime:""})),["a start time"]);
 assert.deepEqual(missingPublishFields(input({venue:""})),["a venue name"]);
 assert.deepEqual(missingPublishFields(input({address:"",city:""})),["an address or city"]);
 // An address with no city still counts (validate() supplies the city for real submissions).
 assert.deepEqual(missingPublishFields(input({city:""})),[]);
 // All day needs no start time.
 assert.deepEqual(missingPublishFields(input({allDay:true,startTime:""})),[]);
});

test("a page names the event by its title or its venue",()=>{
 const page="Welcome to Miami Wonderland at Tropical Park. Christmas Wonderland runs through January 3 with rides, lights and shows.";
 assert.equal(pageNamesEvent(page,"Christmas Wonderland","Tropical Park"),true);   // the title, word for word
 assert.equal(pageNamesEvent("Tropical Park, 7900 SW 40th Street, Miami","Christmas Wonderland","Tropical Park"),true);   // the venue alone
 assert.equal(pageNamesEvent("ANNUAL CHRISTMAS FAIR — tickets on sale now","Christmas Fair",""),true);   // case, punctuation, an extra word
 assert.equal(pageNamesEvent("Sunset Yoga in the Park, every Tuesday","Christmas Wonderland","Tropical Park"),false);   // someone else's event
 assert.equal(pageNamesEvent("","Christmas Wonderland","Tropical Park"),false);   // a page that read as nothing
 assert.equal(pageNamesEvent("Christmas lights and holiday wonderland fun for the family","Christmas Wonderland",""),false);   // scattered words, not the name
 assert.equal(pageNamesEvent("The Miami Holiday Festival returns this weekend with lights all over the park","Miami Holiday Lights Festival",""),true);   // a longer name, shortened on the page
});

test("passing every check publishes at once — even when the screen would only say review",()=>{
 const d=publishDecision("review","Automatic check failed: timeout",ver());
 assert.equal(d.status,"live");
 assert.match(d.reason,/Auto-verified/);
 const approved=publishDecision("approve","Looks like a real public event",ver());
 assert.equal(approved.status,"live");
 assert.equal(approved.reason,"Looks like a real public event");
});

test("failing any check stays in the review queue, with the failure as the reason",()=>{
 const noLink=publishDecision("approve","Looks fine",ver({ok:false,source:false,failures:["The event link didn't load or doesn't name this event or venue"]}));
 assert.equal(noLink.status,"pending");
 assert.match(noLink.reason,/event link didn't load/);
 const noPhoto=publishDecision("review","Thin details",ver({ok:false,photo:false,failures:["No photo could be found for it"]}));
 assert.equal(noPhoto.status,"pending");
 assert.match(noPhoto.reason,/No photo/);
 const thin=publishDecision("review","Thin details",ver({ok:false,fields:false,failures:["Missing a venue name"]}));
 assert.equal(thin.status,"pending");
 assert.match(thin.reason,/Missing a venue name/);
});

test("a screen reject never publishes, verified or not",()=>{
 assert.equal(publishDecision("reject","Spam",ver()).status,"pending");
});

test("the verification fetch may only go to public addresses",()=>{
 for(const ip of ["127.0.0.1","10.0.0.5","172.16.0.1","172.31.255.255","192.168.1.1","169.254.169.254","100.64.0.1","0.0.0.0","224.0.0.1","::1","fe80::1","fd00::1","ff02::1","::ffff:127.0.0.1","not-an-ip",""])
  assert.equal(isPublicAddress(ip),false,ip);
 for(const ip of ["8.8.8.8","93.184.216.34","172.15.0.1","172.32.0.1","2606:4700:4700::1111","::ffff:8.8.8.8"])
  assert.equal(isPublicAddress(ip),true,ip);
});
