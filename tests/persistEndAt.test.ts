import {test} from "node:test";
import assert from "node:assert/strict";
import {db} from "../lib/db";
import {saveEvent} from "../lib/ingestion/persist";
import type {EventRecord} from "../lib/ingestion/types";

// Follow-up to the reread sweep (PR #144): the sweep fills a missing end_at
// from the official page, but a later re-ingest whose reader omits the end
// time used to write that end straight back to null — the upsert assigned
// end_at unconditionally. The upsert now coalesces, so an incoming null
// keeps the stored end and a present end still replaces it. These tests pin
// both halves at the saveEvent boundary: the end value handed to the insert
// ($6) and the upsert clause that interprets it.
const rec=(o:any={}):EventRecord=>({id:"evt-1",title:"Evening Concert",city:"Plantation",venue:"Example Hall",
 date:"2027-01-10",time:"19:00",url:"https://example.com/concert",category:"Music",genre:"Classical",
 desc:"An evening concert.",tags:[],emoji:"",source:"Example Source",latitude:26.1,longitude:-80.2,...o});

async function captureSave(e:EventRecord){
 const origQuery=(db as any).query;
 const inserts:{sql:string;params:any[]}[]=[];
 (db as any).query=async(sql:string,params?:any[])=>{
  if(typeof sql==="string"&&sql.startsWith("select id from venues"))return{rows:[{id:7}],rowCount:1};
  if(typeof sql==="string"&&sql.startsWith("select status from events"))return{rows:[{status:"active"}]};
  if(typeof sql==="string"&&sql.startsWith("insert into events")){inserts.push({sql,params:params||[]});return{rows:[],rowCount:1}}
  return{rows:[]};
 };
 try{await saveEvent(42,e,"America/New_York")}finally{(db as any).query=origQuery}
 assert.equal(inserts.length,1,"expected exactly one event insert");
 return inserts[0];
}

test("re-ingest without an end time keeps the stored end_at",async()=>{
 const {sql,params}=await captureSave(rec());
 // The record states no end: the value handed to the insert is null...
 assert.equal(params[5],null);
 // ...and the upsert coalesces it away, so the stored end_at survives.
 assert.ok(sql.includes("end_at=coalesce(excluded.end_at,events.end_at)"),
  "upsert must preserve a stored end_at when the record has none");
 assert.ok(!sql.includes("end_at=excluded.end_at,"),
  "upsert must not assign end_at unconditionally");
});

test("re-ingest with a new end time updates end_at",async()=>{
 const {sql,params}=await captureSave(rec({endTime:"21:30"}));
 // 9:30 PM on Jan 10, 2027 in America/New_York is 02:30 UTC on Jan 11.
 assert.ok(params[5] instanceof Date);
 assert.equal((params[5] as Date).toISOString(),"2027-01-11T02:30:00.000Z");
 // The same coalesce lets the present value win over the stored one.
 assert.ok(sql.includes("end_at=coalesce(excluded.end_at,events.end_at)"),
  "a present end still updates through the same coalesce");
});
