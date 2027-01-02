import {test} from "node:test";
import assert from "node:assert/strict";
import {db} from "../lib/db";
import {saveEvent} from "../lib/ingestion/persist";
import type {EventRecord} from "../lib/ingestion/types";

const rec=(o:any={}):EventRecord=>({id:"evt-1",title:"Evening Concert",city:"Plantation",venue:"Example Hall",
 date:"2027-01-10",time:"19:00",url:"https://example.com/concert",category:"Music",genre:"Classical",
 desc:"An evening concert.",tags:[],emoji:"",source:"Example Source",latitude:26.1,longitude:-80.2,...o});

const esc=(s:string)=>s.replace(/%/g,"%25").replace(/\r/g,"%0D").replace(/\n/g,"%0A").slice(0,900);

test("diagnostic: fail with the saveEvent error as an annotation",async()=>{
 const origQuery=(db as any).query;
 const seen:string[]=[];
 (db as any).query=async(sql:string,params?:any[])=>{
  seen.push(typeof sql==="string"?sql.slice(0,40):String(sql));
  if(typeof sql==="string"&&sql.startsWith("select id from venues"))return{rows:[{id:7}],rowCount:1};
  if(typeof sql==="string"&&sql.startsWith("select status from events"))return{rows:[{status:"active"}],rowCount:1};
  if(typeof sql==="string"&&sql.startsWith("insert into events"))return{rows:[],rowCount:1};
  return{rows:[],rowCount:0};
 };
 let err="";
 try{await saveEvent(42,rec(),"America/New_York")}catch(e:any){err=String(e&&e.stack||e)}
 finally{(db as any).query=origQuery}
 console.log(`::error::DIAG162 seen=${esc(seen.join(" | "))} err=${esc(err||"none")}`);
 assert.fail("diagnostic failure — see DIAG162 annotation");
});
