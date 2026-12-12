// Server-side keyword search for /api/events (item 1): the search box used to filter only
// the events already fetched for the page, so a word that matched nothing on this page
// looked like no match at all. The database now narrows the rows first.
//
// Why plain ILIKE, not a trigram or full-text index: the query already narrows to a
// date window inside a lat/lng box (both indexed), so the keyword filter only ever runs
// over a few thousand rows at most. A GIN/trigram index would need a one-time build over
// the whole events table on the production database — not something to run the night of
// a hosting cutover. If keyword search ever gets slow, that index is the next step.
export const MAX_SEARCH_WORDS=8;
const escapeLike=(w:string)=>w.replace(/\\/g,"\\\\").replace(/%/g,"\\%").replace(/_/g,"\\_");

/** Split a search string into the words the database must match. One-letter words are
 *  dropped (the client-side filter does the same), so "a" never narrows a search. */
export function searchWords(q:string):string[]{
 return String(q||"").trim().slice(0,100).split(/\s+/).filter(w=>w.length>1).slice(0,MAX_SEARCH_WORDS);
}

/** A WHERE fragment matching every word in the title, the venue name, or the description.
 *  Placeholders start at `firstParam` (the caller passes the next free $n) and each word
 *  reuses its one placeholder across the three columns. Returns an empty clause and no
 *  params when there is nothing searchable. */
export function buildKeywordFilter(q:string,firstParam:number):{clause:string;params:string[]}{
 const words=searchWords(q);
 if(!words.length)return{clause:"",params:[]};
 const params=words.map(w=>`%${escapeLike(w)}%`);
 const clause=words.map((_,i)=>{
  const p=`$${firstParam+i}`;
  return `(e.title ilike ${p} or v.name ilike ${p} or e.description ilike ${p})`;
 }).join(" and ");
 return{clause:` and ${clause}`,params};
}
