// Requirements an event's source states for attending — proof of residency, an ID, an age limit,
// tickets or registration required. Extracted at ingestion into events.good_to_know and shown as a
// "Good to know" callout on the event page. Only what the source states: nothing is guessed, and a
// page that states no requirement yields null. A sentence that says a requirement does NOT apply
// ("no registration required") is not one.
import {richText} from "./ingestion/utils";

const MAX_LEN=400;
const MAX_SENTENCES=2;

// "No registration required", "ID is not required", "registration is optional".
const NEGATED=/\b(not required|isn'?t required|is not required|no\b.{0,40}\brequired\b|not needed|isn'?t needed|no\b.{0,40}\bneeded\b|don'?t need|doesn'?t require|do not require|optional)\b/i;

const REQUIREMENT=[
 // "Proof of Sunrise residency is required…", "Residents only"
 /\bproof of\b.{0,60}\b(residen|address|identity|age)\w*\b/i,
 /\bresiden\w*\b.{0,30}\b(only|required|proof)\b/i,
 /\bresidents only\b/i,
 // "A valid photo ID is required", "Must present ID at the door"
 /\b(photo )?id\b.{0,40}\b(required|must|needed)\b/i,
 /\b(must|need to|required to) (show|present|bring)\b.{0,40}\bid\b/i,
 // "Must be 21 or older", "Ages 18 and over", "Adults only", "21+"
 /\b(21\+|18\+|16\+|must be (at least )?\d+|ages? \d+ (and )?(over|older|up)|adults only|21 and (over|older)|18 and (over|older))\b/i,
 // "Registration required", "Tickets are required", "Must register in advance"
 /\b(registration|tickets?|rsvp|reservations?) (is |are )?(required|mandatory)\b/i,
 /\bmust register\b/i,
 /\badvance registration\b/i,
];

/** The requirement sentences a page or description states, joined into one note (or null). */
export function extractGoodToKnow(htmlOrText:string|null|undefined):string|null{
 const text=richText(String(htmlOrText||""));
 if(!text)return null;
 const sentences=text.split(/\n+/).flatMap(l=>l.split(/(?<=[.!?])\s+/)).map(s=>s.replace(/\s+/g," ").trim())
  .filter(s=>s.length>=20&&s.length<=600);
 const hits=sentences.filter(s=>!NEGATED.test(s)&&REQUIREMENT.some(re=>re.test(s)));
 if(!hits.length)return null;
 const note=hits.slice(0,MAX_SENTENCES).join(" ");
 if(note.length<=MAX_LEN)return note;
 const cut=note.slice(0,MAX_LEN);
 return cut.slice(0,cut.lastIndexOf(" ")).trim()+"…";
}
