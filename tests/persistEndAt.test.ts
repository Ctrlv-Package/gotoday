import {test} from "node:test";
import assert from "node:assert/strict";
import {db} from "../lib/db";
import {saveEvent} from "../lib/ingestion/persist";
import type {EventRecord} from "../lib/ingestion/types";

const rec=(o:any={}):EventRecord=>({id:"evt-1",title:"Evening Concert",city:"Plantation",venue:"Example Hall",
 date:"2027-01-10",time:"19:00",url:"https://example.com/concert",category:"Music",genre:"Classical",
 desc:"An evening concert.",tags:[],emoji:"",source:"Example Source",latitude:26.1,longitude:-80.2,...o});

test("diagnostic: saveEvent completes and inserts once under the stub",async()=>{
 const origQuery=(db as any).query;
 const inserts:{sql:string;params:any[]}[]=[];
 (db as any).query=async(sql:string,params?:any[])=>{
  if(typeof sql==="string"&&sql.startsWith("select id from venues"))return{rows:[{id:7}],rowCount:1};
  if(typeof sql==="string"&&sql.startsWith("select status from events"))return{rows:[{status:"active"}]};
  if(typeof sql==="string"&&sql.startsWith("insert into events")){inserts.push({sql,params:params||[]});return{rows:[],rowCount:1}}
  return{rows:[]};
 };
 try{await saveEvent(42,rec(),"America/New_York")}finally{(db as any).query=origQuery}
 assert.equal(inserts.length,1);
});
