import test from "node:test";
import assert from "node:assert/strict";
import {isAggregatorSourceType,pageStatesCancellation,resolveReportOutcome} from "../lib/reports";
import {POST} from "../app/api/report/route";

// Pedro's report process (Dec 31, 2026): "Option 1 — check first, event stays up." A signed-in
// reader's report changes nothing on the site; at the next ingestion run of the event's source
// the event is re-read fresh and the report settles itself by these rules. The failure this
// guards against is Christmas Wonderland in reverse: a report must never become a second way
// for a live event to be switched off without proof — absence from an aggregator's rolling
// page (AllEvents dropped the fair mid-run) or from a degraded read is not proof of anything.

const base={reVerified:false,changed:false,readComplete:true,aggregator:false,runProtected:false,cancellationConfirmed:false};

test("a re-read that returns the event closes the report: fixed when a field changed, no_change when it didn't",()=>{
 assert.deepEqual(resolveReportOutcome({...base,reVerified:true,changed:true}),{status:"checked_fixed",deactivate:false});
 assert.deepEqual(resolveReportOutcome({...base,reVerified:true,changed:false}),{status:"checked_no_change",deactivate:false});
 // Even a 'Cancelled' report closes as checked when the source still lists the event.
 assert.deepEqual(resolveReportOutcome({...base,reVerified:true,cancellationConfirmed:true}),{status:"checked_no_change",deactivate:false});
});

test("an explicit cancellation on the official page removes the event — even mid-run, even from an aggregator",()=>{
 assert.deepEqual(resolveReportOutcome({...base,cancellationConfirmed:true}),{status:"confirmed_removed",deactivate:true});
 assert.deepEqual(resolveReportOutcome({...base,cancellationConfirmed:true,aggregator:true,runProtected:true,readComplete:false}),{status:"confirmed_removed",deactivate:true});
});

test("absence from a healthy, complete read of a venue/official source removes a listing whose run has ended",()=>{
 assert.deepEqual(resolveReportOutcome({...base}),{status:"confirmed_removed",deactivate:true});
});

test("absence alone never removes a still-running event: only its end date or a cancellation may",()=>{
 assert.deepEqual(resolveReportOutcome({...base,runProtected:true}),{status:"inconclusive",deactivate:false});
});

test("absence from an aggregator's read is inconclusive — the listing stays up",()=>{
 assert.deepEqual(resolveReportOutcome({...base,aggregator:true}),{status:"inconclusive",deactivate:false});
 assert.deepEqual(resolveReportOutcome({...base,aggregator:true,runProtected:true}),{status:"inconclusive",deactivate:false});
});

test("a degraded or incomplete read settles nothing — the listing stays up",()=>{
 assert.deepEqual(resolveReportOutcome({...base,readComplete:false}),{status:"inconclusive",deactivate:false});
});

test("aggregators are the re-listing source types; venues, officials and ticketing are not",()=>{
 assert.equal(isAggregatorSourceType("local-aggregator"),true);
 assert.equal(isAggregatorSourceType("roundup"),true);
 assert.equal(isAggregatorSourceType("venue"),false);
 assert.equal(isAggregatorSourceType("official-city"),false);
 assert.equal(isAggregatorSourceType("official-county"),false);
 assert.equal(isAggregatorSourceType("ticketing"),false);
 assert.equal(isAggregatorSourceType(undefined),false);
 assert.equal(isAggregatorSourceType(null),false);
});

test("only an explicit cancellation statement on the official page counts as one",()=>{
 assert.equal(pageStatesCancellation("This event has been cancelled. Refunds at the door."),true);
 assert.equal(pageStatesCancellation("The concert is canceled until further notice."),true);
 assert.equal(pageStatesCancellation("Event cancelled — see you next year"),true);
 assert.equal(pageStatesCancellation("Cancellation policy: no refunds within 7 days."),false);
 assert.equal(pageStatesCancellation("Postponed to March 3 — all tickets honored."),false);
 assert.equal(pageStatesCancellation("Join us Saturday for the big night!"),false);
 assert.equal(pageStatesCancellation(""),false);
 assert.equal(pageStatesCancellation(null),false);
});

test("a listing report without a session is refused before anything is stored",async()=>{
 const res=await POST({json:async()=>({kind:"listing",id:1,reason:"Cancelled",note:""})} as any);
 assert.equal(res.status,401);
 const body=await res.json();
 assert.equal(body.ok,false);
});
