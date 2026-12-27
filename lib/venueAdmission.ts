// Admission a venue charges just to walk in, verified from the venue's own prices.
// A listing at one of these venues shows Paid + this price even when the source post never
// mentions cost (Flamingo Gardens, Dec 12 2026: the Instagram post said nothing about cost,
// so "Flamingo Pond viewing" showed no Cost section at all while the gardens charge $24).
//
// Why a seed list in code, not a venues-table column: venues rows are created per
// name+address by ingestion (one place can hold several rows), so a column would need
// backfilling and deduping per row; a curated list keyed on the venue NAME is the precise
// mechanism, and it is applied both at ingest (lib/ingestion/utils normalize()) and at
// serve time (app/api/events/route.ts, lib/event-detail.ts loadEvent), so already-ingested
// rows show the price immediately and re-ingestion persists it.
//
// NEVER invent a price: an entry lands here only with a price verified from the venue's own
// site or a reliable source checked the day it was added (see `verified` + `source` per
// entry). A venue known to charge, whose price could NOT be verified, gets {paid:true}
// with no priceText — Paid with no number beats a guessed number.
export type VenueAdmission={paid:true;priceText?:string;verified:string;source:string};

const norm=(s:string)=>String(s||"").toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9]+/g," ").trim();

export const VENUE_ADMISSION:Record<string,VenueAdmission>={
 // Flamingo Gardens, Davie — $24 adult (12+), $17 child (3–11), under 2 free.
 // Verified Dec 12, 2026: flamingogardens.org ticket prices via ThingsMIA (checked Dec 4,
 // 2026 against flamingogardens.org) and the Winter Wonderland ticket notice ($24/$17/free),
 // corroborated by Visit Florida, Weston Journal and Planet Whitley the same day.
 "flamingo gardens":{paid:true,priceText:"$24 adult (12+), $17 child (3–11), under 2 free",verified:"2026-12-12",source:"flamingogardens.org, via ThingsMIA Dec 4 2026 check + Winter Wonderland ticket notice"},
 // Museum of Discovery and Science, Fort Lauderdale — general-admission Discovery Pass
 // bought online: $29.50 adult, $24 child (1–12), infant (0–12 months) free. Walk-up is
 // higher ($31.50/$26) and tri-county residents pay less, so the priceText says "online".
 // Verified Dec 12, 2026 from the museum's own tickets page (mods.org/tickets).
 "museum of discovery and science":{paid:true,priceText:"$29.50 adult, $24 child (1–12), under 1 free (online)",verified:"2026-12-12",source:"mods.org/tickets"},
 "mods":{paid:true,priceText:"$29.50 adult, $24 child (1–12), under 1 free (online)",verified:"2026-12-12",source:"mods.org/tickets"},
 // Zoo Miami — gate price $30 adult (13+), $26 child (3–12), under 3 free, tax included.
 // Verified Dec 12, 2026: the zoo's own ticket page per checks Nov 16–28, 2026
 // (parklandvoyage, expatcove, Medium local guide). The zoo's FAQ page still lists the
 // older $25.95/$21.95 + tax; the ticket page's $30/$26 is the current gate price and
 // online tickets are a few dollars less ($27.10/$23.36).
 "zoo miami":{paid:true,priceText:"$30 adult (13+), $26 child (3–12), under 3 free",verified:"2026-12-12",source:"zoomiami.org ticket page, per Nov 2026 checks"},
 "miami dade zoological park and gardens":{paid:true,priceText:"$30 adult (13+), $26 child (3–12), under 3 free",verified:"2026-12-12",source:"zoomiami.org ticket page, per Nov 2026 checks"},
 // Butterfly World, Coconut Creek — $32.50 adult (12+), $22.50 child (3–11), under 2 free,
 // plus tax. Verified Dec 12, 2026: butterflyworld.com's own gift-card page lists the
 // with-tax totals ($34.76/$24.08) for the same $32.50/$22.50 base, corroborated by
 // ThingsMIA (checked Dec 4, 2026 against butterflyworld.com) and Visit Lauderdale.
 "butterfly world":{paid:true,priceText:"$32.50 adult (12+), $22.50 child (3–11), under 2 free (plus tax)",verified:"2026-12-12",source:"butterflyworld.com gift-card page + ThingsMIA Dec 4 2026 check"},
 // Broward Center for the Performing Arts, Fort Lauderdale — every performance is
 // ticketed ("Everyone attending must have a ticket", browardcenter.org). No priceText:
 // the price varies by show and seat, and no single number is this venue's price.
 // Verified Dec 27, 2026 from the venue's own page for Death Becomes Her (Dec 15–27,
 // 2026, Au-Rene Theater): "All ticket prices plus applicable service charges" +
 // "Buy Tickets Now" → Ticketmaster, and the Ticketmaster listing for the same show
 // is Paid; face value $55.04–$227.60 per the Florida Theater on Stage review.
 // The two stored venue-name forms (the center, and its Au-Rene Theater) both map here.
 "broward center for the performing arts":{paid:true,verified:"2026-12-27",source:"browardcenter.org/events/detail/death-becomes-her + Ticketmaster listing (Paid)"},
 "au rene theater at the broward center":{paid:true,verified:"2026-12-27",source:"browardcenter.org/events/detail/death-becomes-her + Ticketmaster listing (Paid)"},
 "au rene theater":{paid:true,verified:"2026-12-27",source:"browardcenter.org/events/detail/death-becomes-her + Ticketmaster listing (Paid)"},
};

/** The admission for a venue name, or null when the venue isn't a known ticketed one.
 *  Matches on the venue name only (an address tail is ignored), so "Flamingo Gardens,
 *  3750 S Flamingo Rd" still matches. */
export function admissionForVenue(venue?:string|null):VenueAdmission|null{
 if(!venue)return null;
 const name=norm(String(venue).split(",")[0]);
 return VENUE_ADMISSION[name]||null;
}

/** The listing itself says admission is free ("free admission", "admission is free", "no
 *  charge", "Cost: FREE") — that beats the venue default (a free-admission day, a free
 *  community night, MODS Sensory-Friendly Sunday mornings, which the museum lists as
 *  "Cost: FREE"). A bare "free" elsewhere ("free parking", "kids under 2 free", "free
 *  with museum admission" — the program is free, admission still costs) does not. */
export const EXPLICIT_FREE=/\bfree (admission|entry|event|for all|for everyone|to attend)\b|\b(admission|entry) is free\b|\bno (cost|charge|admission)\b|\bfree (community )?(day|night|weekend)\b|\b(cost|admission|entry|tickets?):\s*free\b|\boffer(s|ing)? free (?!parking\b|with\b)/i;

/** The listing says it is a separately ticketed happening, not day admission (Zoo Lights
 *  is not Zoo Miami day admission; a night/evening event at a ticketed venue is not
 *  covered by day admission either, and a members-only early access isn't general
 *  admission): the venue's day price must never stand in for its ticket. A listing
 *  blocked here keeps its Paid mark with no amount rather than a wrong price. */
export const SEPARATE_TICKET=/\bseparate(ly)? ticket|not included in (.* )?admission|after[- ]hours|ticketed (event|evening|night|experience)\b|\bnights?\b|\bevening\b|\bzoo lights\b|\bmember(s)? (early access|only|exclusive)\b/i;

/** The admission price to show for a listing at a known ticketed venue, or null when none
 *  applies: a stated price wins, an explicit "free admission" wins, a separately ticketed
 *  event keeps its own (unknown) price. Pure, so the list route and the event page can
 *  apply it to rows ingested before the rule existed. */
export function venueAdmissionPrice(e:{venue?:string|null;title?:string;desc?:string|null;priceText?:string|null}):string|null{
 const adm=admissionForVenue(e.venue);
 if(!adm||!adm.priceText)return null;
 if(e.priceText&&/\$\s*[1-9]/.test(e.priceText))return null;
 // A stored price of exactly "Free" is an explicit statement (library and page-cost readers
 // store it that way); it is not a missing price. "Free with Museum admission" is different —
 // the program is free but admission is still paid — so only a bare "Free" blocks here.
 if(/^\s*free\s*[.!]?$/i.test(e.priceText||""))return null;
 if(EXPLICIT_FREE.test(`${e.title||""} ${e.desc||""} ${e.priceText||""}`))return null;
 if(SEPARATE_TICKET.test(`${e.title||""} ${e.desc||""}`))return null;
 return adm.priceText;
}

/** The venue is a known ticketed one and the listing has no verified price of
 *  its own: the show is Paid, with no amount — the same guards as
 *  venueAdmissionPrice (a stated price, an explicit "free admission", a
 *  separately ticketed happening all win). This is the serve-time half of the
 *  {paid:true} entries: normalize() already flips such rows at ingest, but
 *  rows ingested before the entry existed still read Free until this runs. */
export function venueIsPaid(e:{venue?:string|null;title?:string;desc?:string|null;description?:string|null;priceText?:string|null}):boolean{
 const adm=admissionForVenue(e.venue);
 if(!adm)return false;
 if(/^\s*free\s*[.!]?$/i.test(e.priceText||""))return false;
 if(EXPLICIT_FREE.test(`${e.title||""} ${e.desc||e.description||""} ${e.priceText||""}`))return false;
 if(SEPARATE_TICKET.test(`${e.title||""} ${e.desc||e.description||""}`))return false;
 return true;
}

/** Apply a ticketed venue's Paid mark to a serve-time record (list row, event
 *  page, saved card): the venue charges, so the listing is not Free and carries
 *  no assumed-Free warning; the "Paid" tag makes the facets, the card overlay
 *  and the detail badges all read Paid. No priceText is invented — a paid-only
 *  entry adds the mark, not an amount. */
export function applyTicketedVenue(e:{venue?:string|null;title?:string;desc?:string|null;description?:string|null;priceText?:string|null;tags?:string[];isFree?:boolean;freeAssumed?:boolean}):void{
 if(e.priceText||!venueIsPaid(e))return;
 e.isFree=false;e.freeAssumed=undefined;
 const tags=(e.tags||[]).filter(t=>!/^free$/i.test(t.trim()));
 if(!tags.some(t=>/^paid$/i.test(t.trim())))tags.push("Paid");
 e.tags=tags;
}
