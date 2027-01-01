// Reports about event pages. Two flows share the event_reports table:
//
// - Listing reports (Pedro's process, Dec 31, 2026): a signed-in reader taps "Report something
//   wrong with this event" and picks a category below. Submitting changes NOTHING on the live
//   site — the event stays up exactly as-is, and a report alone can never hide, flag or remove
//   it. At the next ingestion run of the event's source the event is force re-verified against
//   the source (lib/ingestion/persist.ts busts its read caches first) and the report resolves
//   itself by the rules in resolveReportOutcome — no admin chore. One open report per user per
//   event; different users may each report.
// - Community-event reports: anonymous (reason + optional note, no account, no contact details).
//   A community event has no source to re-check against, so these still wait in the admin review
//   list until a person acts on them — with two exceptions that need no person: a report whose
//   event's date has passed (either kind) dismisses itself, and a report whose listing no
//   longer exists closes itself as inconclusive (persist.ts closeOutReports, chunk 4).
export const REPORT_REASONS=["Wrong date or time","Wrong place","Wrong price","Cancelled","Wrong photo","Other"] as const;
// Reasons a stored report or an older client may still carry. "Wrong details" was offered until
// Dec 31, 2026, when the categories were aligned to Pedro's list; it stays acceptable so nothing
// already in flight breaks.
const ACCEPTED_REASONS:readonly string[]=[...REPORT_REASONS,"Wrong details"];
export type ReportKind="listing"|"community";
export function validateReport(kind:unknown,id:unknown,reason:unknown,note:unknown):{error:string}|{kind:ReportKind;id:number;reason:string;note:string}{
 if(kind!=="listing"&&kind!=="community")return{error:"Unknown event type."};
 const n=Number(id);if(!Number.isInteger(n)||n<=0)return{error:"Unknown event."};
 if(typeof reason!=="string"||!ACCEPTED_REASONS.includes(reason))return{error:"Pick what is wrong."};
 const clean=String(note||"").replace(/\s+/g," ").trim().slice(0,500);
 return{kind,id:n,reason,note:clean};
}

// ---- Automatic resolution of listing reports (the decision rules; persist.ts gathers the facts) ----

/** The statuses a listing report can resolve to. "open" is the only state a report is submitted
 *  into; dismissal — the admin's by hand (app/api/admin/reports), or the automatic past-date
 *  dismissal in persist.ts closeOutReports — uses "resolved". */
export type ReportResolution="checked_fixed"|"checked_no_change"|"confirmed_removed"|"inconclusive";

/** Source types that merely re-list other people's events (AllEvents' rolling city pages, the
 *  holiday-lights guides): an event missing from one of their reads proves nothing — the
 *  Christmas Wonderland fair (Dec 30, 2026) vanished from AllEvents' weekend page while it was
 *  still running. Absence from a venue's or an official body's own source is a different matter. */
export const AGGREGATOR_SOURCE_TYPES:readonly string[]=["local-aggregator","roundup"];
export function isAggregatorSourceType(type:unknown):boolean{
 return typeof type==="string"&&AGGREGATOR_SOURCE_TYPES.includes(type);
}

export type ReportOutcome={status:ReportResolution;deactivate:boolean};
/** Decide a listing report from what the source's run found. Pedro's rules:
 *  - The run returned the event: the fresh read already flowed into the listing through the
 *    normal persist path — the report closes as fixed (a field changed) or no_change.
 *  - The event's official page explicitly states a cancellation: that is an actual
 *    cancellation, the one thing besides its end date passing that may switch off an event
 *    whose run has not ended — deactivate, confirmed.
 *  - The event is absent from a healthy, complete read of a venue/official (non-aggregator)
 *    source, and the listing's own run has ended (not end-date protected): the source has
 *    dropped it — deactivate, confirmed.
 *  - Anything else — absent only from an aggregator, a degraded or incomplete read, or a
 *    still-running event with no cancellation evidence: the listing STAYS live and the
 *    report closes as inconclusive. Absence is never proof on its own. */
export function resolveReportOutcome(o:{reVerified:boolean;changed:boolean;readComplete:boolean;aggregator:boolean;runProtected:boolean;cancellationConfirmed:boolean}):ReportOutcome{
 if(o.reVerified)return{status:o.changed?"checked_fixed":"checked_no_change",deactivate:false};
 if(o.cancellationConfirmed)return{status:"confirmed_removed",deactivate:true};
 if(!o.aggregator&&o.readComplete&&!o.runProtected)return{status:"confirmed_removed",deactivate:true};
 return{status:"inconclusive",deactivate:false};
}

/** Does a page's visible text explicitly state a cancellation? Only unambiguous phrases count
 *  ("has been cancelled", "is canceled", ...): a "cancellation policy" line or a bare
 *  "cancelled" somewhere in a footer must never switch an event off, so anything weaker is
 *  left to the inconclusive path. ("Postponed" alone is not a cancellation — a postponed
 *  event still happens, on its new date.) */
const CANCELLATION_PHRASES=[/\bhas been cancelled\b/i,/\bhas been canceled\b/i,/\bis cancelled\b/i,/\bis canceled\b/i,/\bevent (?:has been |is )?(?:cancelled|canceled)\b/i,/\b(?:cancelled|canceled) until further notice\b/i];
export function pageStatesCancellation(text:unknown):boolean{
 const t=String(text||"");
 if(!t)return false;
 return CANCELLATION_PHRASES.some(r=>r.test(t));
}
