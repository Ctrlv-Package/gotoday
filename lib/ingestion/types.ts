export type EventRecord={id:string;title:string;city:string;venue:string;date:string;time:string;endTime?:string;url:string;sourceUrl?:string;image?:string;imageBorrowed?:boolean;category:string;genre:string;desc:string;tags:string[];emoji:string;source:string;priceText?:string;isFree?:boolean;lastVerified?:string;address?:string;latitude?:number;longitude?:number;distanceMiles?:number;eventType?:"event"|"class"|"program"|"league"|"meeting"|"attraction"|"unknown";isDiscoveryEligible?:boolean;ageMin?:number;ageMax?:number;registrationUrl?:string;registrationText?:string;recurrence?:string;likes?:number;goodToKnow?:string;
/** Ingest-only, never persisted or rendered. Set by a reader that states the source did not state
 *  a time (allDay below is the positive opposite) or a place: the publish gate
 *  (discoveryRejection) rejects such records instead of publishing a midnight "All day" or a
 *  borrowed home city. Stored rows never carry these flags, so read-time calls are unaffected. */
allDay?:boolean;timeUnknown?:boolean;placeUnknown?:boolean;
/** The Free mark is a last-resort default, not a stated fact: the reader, the community-market
 *  rule and enrichment all found nothing, so the event is shown Free with a warning asking the
 *  reader to confirm with the organizer. Persisted (free_assumed), so the render layer can tell
 *  assumed Free apart from verified Free — the warning must never appear on a verified-Free event. */
freeAssumed?:boolean};
export type EventSource={name:string;type:string;url:string;priority:number;fetch:(startDate:string,endDate:string)=>Promise<EventRecord[]>;enabled?:boolean;remote?:boolean;timezone?:string;region?:string;platform?:string};
