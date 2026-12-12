// Server-side keyword search for /api/events (item 1): the search box used to filter only
// the events already fetched for the page, so a word that matched nothing on this page
// looked like no match at all. The database now narrows the rows first.
//
// Why plain ILIKE, not a trigram or full-text index: the query already narrows to a
// date window inside a lat/lng box (both indexed), so the keyword filter only ever runs
// over a few thousand rows at most. A GIN/trigram index would need a one-time build over
// the whole events table on the production database — not something to run the night of
// a hosting cutover. If keyword search ever gets slow, that index is the next step.
import {FACET_WORD_SQL,FACET_WORD_KEY} from "./facets";
export const MAX_SEARCH_WORDS=8;
const escapeLike=(w:string)=>w.replace(/\\/g,"\\\\").replace(/%/g,"\\%").replace(/_/g,"\\_");

/** Split a search string into the words the database must match. One-letter words are
 *  dropped (the client-side filter does the same), so "a" never narrows a search. */
export function searchWords(q:string):string[]{
 return String(q||"").trim().slice(0,100).split(/\s+/).filter(w=>w.length>1).slice(0,MAX_SEARCH_WORDS);
}

/** Extra fragment for a word that names a facet ("paid", "outdoor", "kids"): the facet
 *  itself, not just the word in the text. The facet fragments are constants, never user
 *  input — the word's placeholder is only used for the ILIKE matches. */
function facetClause(key:string):string{
 switch(key){
  case "paid":return `(e.is_free is not true or e.price_text ilike '%$%')`;
  case "free":return `(e.is_free is true)`;
  case "kids":return `(e.age_max <= 17 or e.title ~* '${FACET_WORD_SQL.kids}' or e.description ~* '${FACET_WORD_SQL.kids}')`;
  case "outdoor":return `(v.name ~* '${FACET_WORD_SQL.outdoor}' or e.title ~* '${FACET_WORD_SQL.outdoor}' or e.description ~* '${FACET_WORD_SQL.outdoor}')`;
  case "indoor":return `(v.name ~* '${FACET_WORD_SQL.indoor}' or e.title ~* '${FACET_WORD_SQL.indoor}' or e.description ~* '${FACET_WORD_SQL.indoor}')`;
  default:{
   const pat=FACET_WORD_SQL[key];
   return pat?`(e.title ~* '${pat}' or e.description ~* '${pat}')`:"";
  }
 }
}

/** A WHERE fragment matching every word in the title, the venue name, the description,
 *  the category/genre, or the tags — or, for a word that names a facet, the facet
 *  itself (see facetClause). Placeholders start at `firstParam` (the caller passes
 *  the next free $n) and each word reuses its one placeholder across the columns.
 *  Returns an empty clause and no params when there is nothing searchable. */
export function buildKeywordFilter(q:string,firstParam:number):{clause:string;params:string[]}{
 const words=searchWords(q);
 if(!words.length)return{clause:"",params:[]};
 const params=words.map(w=>`%${escapeLike(w)}%`);
 const clause=words.map((w,i)=>{
  const p=`$${firstParam+i}`;
  const text=`(e.title ilike ${p} or v.name ilike ${p} or e.description ilike ${p} or e.category ilike ${p} or e.genre ilike ${p} or array_to_string(e.tags,' ') ilike ${p})`;
  const key=FACET_WORD_KEY[w.toLowerCase()];
  const extra=key?facetClause(key):"";
  return extra?`(${text} or ${extra})`:text;
 }).join(" and ");
 return{clause:` and ${clause}`,params};
}
