import {test} from "node:test";
import assert from "node:assert/strict";
import {db} from "../lib/db";
import {fillFromCopies,mergeCost} from "../lib/copies";

// The day scan in fillFromCopies is the site's heaviest read (Neon: 172k calls in 3 days, ~1 MB each),
// so its rows are cached per day. These tests stub db.query and count only the day-scan query.
const TZ="America/New_York";
const dayRowsByDay:Record<string,any[]>={
 "2026-10-31":[{id:2,title:"Boo Bash",description:"A long real description of the Boo Bash event with plenty of detail.",image_url:"/img/xyz",city:"Hollywood",age_min:5,age_max:12,start_at:"2026-10-31T22:00:00.000Z",end_at:null,source:"City Calendar",venue:"ArtsPark",address:null,lat:null,lng:null}],
 "2026-11-01":[],
};
const ev=(o:any={})=>({id:1,source:"City Calendar",title:"Boo Bash",description:"",image:null,city:"Hollywood, FL",lat:null,lng:null,ageMin:null,ageMax:null,start:new Date("2026-10-31T18:00:00-04:00"),tz:TZ,...o} as any);

test("day scan is cached per day, fills from a copy, and never counts the event itself as a copy",async()=>{
 const orig=(db as any).query;
 let dayScans=0;
 (db as any).query=async(sql:string,params?:any[])=>{
  if(typeof sql==="string"&&sql.includes("local_date=$1::date")){dayScans++;return{rows:dayRowsByDay[params?.[0]]??[]}}
  return{rows:[]};
 };
 try{
  const out=await fillFromCopies(ev());
  assert.equal(out.image,"/img/xyz");
  assert.equal(out.description,dayRowsByDay["2026-10-31"][0].description);
  assert.equal(out.ageMin,5);
  assert.equal(out.ageMax,12);
  assert.equal(dayScans,1);
  // A second event on the same day reuses the cached rows: no second scan.
  await fillFromCopies(ev({id:3,title:"Fall Festival",description:"",image:null}));
  assert.equal(dayScans,1);
  // A different day scans again.
  await fillFromCopies(ev({id:4,start:new Date("2026-11-01T18:00:00-05:00")}));
  assert.equal(dayScans,2);
  // The copy itself, on its own day, must not count as its own copy.
  const self=await fillFromCopies(ev({id:2}));
  assert.equal(self.image,null);
  assert.equal(dayScans,2);
 }finally{(db as any).query=orig}
});

// The cost call the list route makes when it merges copies (mergeCopy): the detail page
// must make the same call, or its Free/Paid badge disagrees with its own card
// (db-3981018: its own row says not-free, the card says Free from another copy).
test("mergeCost: a free copy makes the event free, a priced copy makes it paid — paid always wins",()=>{
 const free={isFree:true,priceText:null,title:"Symphony in the Park: Holiday Favorites",desc:"Enjoy a holiday concert al fresco.",tags:["Family"]};
 const plain={isFree:false,priceText:null,title:"Symphony in the Park: Holiday Favorites",desc:"Enjoy a holiday concert al fresco.",tags:["Family"]};
 const paid={isFree:false,priceText:"$5",title:"Symphony in the Park: Holiday Favorites",desc:"Tickets $5.",tags:["Paid"]};
 assert.deepEqual(mergeCost(plain,[free]),{isFree:true,priceText:undefined});
 assert.deepEqual(mergeCost(plain,[paid]),{isFree:false,priceText:"$5"});
 assert.deepEqual(mergeCost(free,[paid]),{isFree:false,priceText:"$5"});
 assert.deepEqual(mergeCost(paid,[free]),{isFree:false,priceText:"$5"});
 assert.deepEqual(mergeCost(plain,[]),{isFree:false,priceText:undefined});
 assert.deepEqual(mergeCost(plain,[{isFree:false,priceText:"Free admission",title:"Symphony in the Park: Holiday Favorites",desc:"Free admission.",tags:[]}]),{isFree:true,priceText:"Free admission"});
 // "$5 parking" is a price for parking, not admission: the list route doesn't call it paid either.
 assert.deepEqual(mergeCost(plain,[{isFree:false,priceText:"$5 parking",title:"Symphony in the Park: Holiday Favorites",desc:"Parking $5.",tags:[]}]),{isFree:false,priceText:"$5 parking"});
 // An explicit "Free admission" on one copy beats a bare "Paid" tag on another: the list
 // route clears the inferred paid flags when the combined stated cost is free, so the card
 // stays Free — and so must the page (Codex review on PR #73).
 assert.deepEqual(mergeCost(
  {isFree:false,priceText:"Free admission",title:"Symphony in the Park: Holiday Favorites",desc:"Free admission.",tags:[]},
  [{isFree:false,priceText:null,title:"Symphony in the Park: Holiday Favorites",desc:"Enjoy a holiday concert al fresco.",tags:["Paid"]}]),
  {isFree:true,priceText:"Free admission"});
});
