import {test} from "node:test";
import assert from "node:assert/strict";
import {db} from "../lib/db";
import {pickTopic,stockPicture} from "../lib/stockPhotos";

// Fix C (Dec 22, 2026): the last-resort community fallback — an event no
// reading can classify still gets a photo, never an empty image. The DB is
// mocked: the library holds community + crafts photos (no chess, no civic),
// the AI reader has decided nothing, and missing-photo inserts are captured.
const captured:{sql:string;params:any[]}[]=[];
(db as any).query=async(sql:string,params?:any[])=>{
 if(typeof sql==="string"&&sql.includes("from stock_photos"))return{rows:[
  {topic:"community",photo_id:1,image:"/img/c1"},
  {topic:"community",photo_id:2,image:"/img/c2"},
  {topic:"crafts",photo_id:3,image:"/img/cr1"}]};
 if(typeof sql==="string"&&sql.includes("insert into missing_photos")){captured.push({sql,params:params||[]});return{rowCount:1}}
 return{rows:[]};
};
const loggedFor=(title:string)=>captured.find(c=>c.params[2]===title);

// The Dec 22 9:30 AM check found these with NO image at all: the two church
// notices match no keyword rule and no related topic, so before Fix C
// stockPicture returned "" and every backup loop required a truthy image.
test("stockPicture returns a community photo (not '') for an unclassifiable church notice",async()=>{
 const p=await stockPicture({title:"No Mid-Week Services TONIGHT",desc:"",tags:[],source:"Plantation Baptist Church",venue:"Plantation Baptist Church"});
 assert.ok(["/img/c1","/img/c2"].includes(p),`expected a community photo, got ${JSON.stringify(p)}`);
});

test("the fallback is logged as generic:community, with the topic still blank for the monthly review",async()=>{
 const p=await stockPicture({title:"Simple Steps Recovery Ministry",desc:"",tags:[],source:"Plantation Baptist Church",venue:"Plantation Baptist Church"});
 assert.ok(["/img/c1","/img/c2"].includes(p));
 const row=loggedFor("Simple Steps Recovery Ministry");
 assert.ok(row,"expected a missing_photos row for the event");
 assert.equal(row.params[4],"");   // topic: still blank — the gap is real
 assert.equal(row.params[5],"generic:community");
});

test("stockPicture returns a community photo for 'Out on the holiday magic' (holiday/magic alone match nothing)",async()=>{
 const p=await stockPicture({title:"Out on the holiday magic",desc:"",tags:[],source:"Zoo Miami",venue:"Zoo Miami"});
 assert.ok(["/img/c1","/img/c2"].includes(p),`expected a community photo, got ${JSON.stringify(p)}`);
});

// The observed miss that gets a narrow keyword rule (docs/photos.md stopping
// rule: one category, not per-title rules): pottery is a craft, so the title
// resolves to crafts and gets a crafts photo — it no longer depends on the
// next morning's AI read. A clay tennis court is still tennis, not crafts.
test("pickTopic: pinch-pot / pottery / clay → crafts; clay court → tennis",()=>{
 assert.equal(pickTopic({title:"Pinch Pots & Pints",desc:"",tags:[],source:"Laser Wolf",venue:"Laser Wolf"},"none"),"crafts");
 assert.equal(pickTopic({title:"Pottery Night",desc:"",tags:[],source:"City of Weston",venue:"Weston Branch"},"none"),"crafts");
 assert.equal(pickTopic({title:"Clay Play",desc:"",tags:[],source:"City of Weston",venue:"Weston Branch"},"none"),"crafts");
 assert.equal(pickTopic({title:"Clay Court Tennis",desc:"",tags:[],source:"City of Weston",venue:"Weston Branch"},"none"),"tennis");
});

test("stockPicture: 'Pinch Pots & Pints' gets a crafts photo and logs nothing",async()=>{
 const p=await stockPicture({title:"Pinch Pots & Pints",desc:"",tags:[],source:"Laser Wolf",venue:"Laser Wolf"});
 assert.equal(p,"/img/cr1");
 assert.equal(loggedFor("Pinch Pots & Pints"),undefined);
});

// The specific-topic guard is unchanged: a named subject with no photo in the
// library still gets nothing borrowed from another type — a chess club with a
// community photo is worse than no photo, and the type is queued to be added.
test("SPECIFIC topics still return '' (no change to the specific-topic guard)",async()=>{
 const p=await stockPicture({title:"Chess Club",desc:"",tags:[],source:"City of Weston",venue:"Weston Branch"});
 assert.equal(p,"");
 const row=loggedFor("Chess Club");
 assert.ok(row,"expected a missing_photos row for the chess club");
 assert.equal(row.params[4],"chess");
 assert.equal(row.params[5],"none");
});
