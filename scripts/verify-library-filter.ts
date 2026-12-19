// Verification for the library-filter fix: the 10 Weston Library board events
// (source "Broward County Library") must all pass (null), and the two guard
// cases must still be rejected.
import {discoveryRejection} from "../lib/ingestion/utils";
const SRC="Broward County Library";
const ev=(title:string,source=SRC,tags:string[]=[])=>({id:"x",title,date:"2026-12-19",time:"10:00:00",city:"Weston, FL",venue:"Weston Branch Library",desc:"",tags,source} as any);
const board=[
 "Chair Yoga",
 "Yoga with Carol",
 "Mindfulness and Meditation",
 "Workout Your Brain & Body — Ageless Grace",
 "Practice Conversational English",
 "English Café",
 "Spanish Café",
 "U.S. Citizenship and Naturalization Course",
 "Watercolor Painting Class",
 "Knitting & Crochet Club",
 "Weston Book Club",
];
let fail=0;
for(const t of board){
 const r=discoveryRejection(ev(t));
 console.log(r===null?"PASS ":"FAIL ",JSON.stringify(t),"->",r);
 if(r!==null)fail++;
}
// Same titles as the feed actually carries them: library feeds tag these "Class", which is
// how the café titles get dropped in production (SKILL_COURSE + classTag) even though the
// bare title passes. All must still pass from a library source.
for(const t of board){
 const r=discoveryRejection(ev(t,SRC,["Class"]));
 console.log(r===null?"PASS ":"FAIL ",JSON.stringify(t),"+[Class] ->",r);
 if(r!==null)fail++;
}
// Guard cases: must STILL be rejected even from a library source.
const guards:[string,string][]=[
 ["Library Closed for Thanksgiving","announcement"],
 ["Library Advisory Board Meeting","meeting"],
];
for(const [t,want] of guards){
 const r=discoveryRejection(ev(t));
 const ok=r===want;
 console.log(ok?"PASS ":"FAIL ",JSON.stringify(t),"->",r,"(want",want+")");
 if(!ok)fail++;
}
// Non-library control: the same class titles from a non-library source must still reject,
// so the exemption is library-only.
const controls:[string,string,string[]][]=[
 ["Chair Yoga","fitness-class",[]],
 ["English Café","recurring-instruction",["Class"]],
 ["U.S. Citizenship and Naturalization Course","service-or-support",[]],
 ["Practice Conversational English","recurring-instruction",[]],
];
for(const [t,want,tags] of controls){
 const r=discoveryRejection(ev(t,"City of Weston",tags));
 const ok=r===want;
 console.log(ok?"PASS ":"FAIL ","[non-library]",JSON.stringify(t),"->",r,"(want",want+")");
 if(!ok)fail++;
}
console.log(fail===0?"ALL CHECKS PASSED":`${fail} CHECK(S) FAILED`);
process.exit(fail===0?0:1);
