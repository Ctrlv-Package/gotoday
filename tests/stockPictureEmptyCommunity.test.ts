import {test} from "node:test";
import assert from "node:assert/strict";
import {db} from "../lib/db";
import {stockPicture} from "../lib/stockPhotos";

// Fix C edge: the last-resort community photo only exists when the community
// topic itself has a photo in the library. With no community photo, the card
// still ships empty (nothing can be conjured) and the gap is logged as "none".
// Separate file from stockPictureFallback.test.ts so the module-level library
// cache is fresh for this library.
const captured:{sql:string;params:any[]}[]=[];
(db as any).query=async(sql:string,params?:any[])=>{
 if(typeof sql==="string"&&sql.includes("from stock_photos"))return{rows:[
  {topic:"crafts",photo_id:3,image:"/img/cr1"}]};
 if(typeof sql==="string"&&sql.includes("insert into missing_photos")){captured.push({sql,params:params||[]});return{rowCount:1}}
 return{rows:[]};
};

test("no community photo in the library: unclassifiable title still returns '', logged as none",async()=>{
 const p=await stockPicture({title:"No Mid-Week Services TONIGHT",desc:"",tags:[],source:"Plantation Baptist Church",venue:"Plantation Baptist Church"});
 assert.equal(p,"");
 assert.equal(captured[0]?.params[5],"none");
});
